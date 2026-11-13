import { useEffect, useMemo, useState } from 'react'
import { api, type CleanupCategory, type CleanupPreview, type Run, type RunIdResp } from '../api'
import { fmtBytes, fmtTime, notify, useLoad } from '../lib'
import DataTable, { type Column } from '../components/DataTable'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import LogPanel from '../components/LogPanel'
import StateBlock from '../components/StateBlock'

function estimateText(c: CleanupCategory): string { return `${fmtBytes(c.estimate_bytes)}${c.estimate_bytes !== null && !c.precise ? '（估算）' : ''}` }

export default function Cleanup() {
  const preview = useLoad<CleanupPreview>(() => api.get<CleanupPreview>('/api/cleanup/preview'))
  const [selected, setSelected] = useState<string[]>([])
  const [initialized, setInitialized] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [volumeConfirm, setVolumeConfirm] = useState<ConfirmSpec | null>(null)
  const [runBusy, setRunBusy] = useState(false)
  const [runActive, setRunActive] = useState(false)
  const [approved, setApproved] = useState<{ categories: CleanupCategory[]; preview: CleanupPreview; estimate: { sum: number; unknown: boolean } } | null>(null)
  const [runId, setRunId] = useState<number | null>(null)
  const [lastRun, setLastRun] = useState<Run | null>(null)
  const [before, setBefore] = useState<CleanupPreview | null>(null)
  const [beforeEstimate, setBeforeEstimate] = useState<{ sum: number; unknown: boolean } | null>(null)
  const [after, setAfter] = useState<CleanupPreview | null>(null)
  const [afterLoading, setAfterLoading] = useState(false)
  const [afterError, setAfterError] = useState('')
  const locked = runBusy || runActive || approved !== null || afterLoading
  const categories = preview.data?.categories ?? []

  useEffect(() => {
    if (!preview.data || initialized) return
    setSelected((preview.data.categories ?? []).filter((c) => c.default && c.value !== 'volumes').map((c) => c.value)); setInitialized(true)
  }, [preview.data, initialized])
  const chosen = useMemo(() => categories.filter((c) => selected.includes(c.value)), [categories, selected])
  const estimateTotal = useMemo(() => {
    let sum = 0, unknown = false
    for (const c of chosen) {
      if (c.estimate_bytes === null || c.estimate_bytes === undefined || !Number.isFinite(c.estimate_bytes) || c.estimate_bytes < 0) unknown = true
      else sum += c.estimate_bytes
    }
    return { sum, unknown }
  }, [chosen])
  function toggle(value: string) { if (!locked && !preview.loading) setSelected((s) => s.includes(value) ? s.filter((x) => x !== value) : [...s, value]) }
  function buildConfirm(items: CleanupCategory[], estimate: { sum: number; unknown: boolean }): ConfirmSpec {
    return {
      title: '按已确认类别执行空间清理',
      objects: items.map((c) => `${c.label}（${c.value}）：候选 ${c.candidates} 个，预计可回收 ${estimateText(c)}；规则：${c.note || '无'}`),
      impact: `只提交以上 ${items.length} 个具体类别，不替换为全局 prune。确认期间类别已锁定；删除对象的数据将永久丢失。`,
      deletesData: true, confirmLabel: '按以上类别执行',
      extra: `确认快照中的预计合计：${estimate.unknown ? '部分类别未知' : fmtBytes(estimate.sum)}（估算，类别可能重叠，并非实际释放量）。逐项结果以日志为准。`,
    }
  }
  function askRun() {
    if (locked || preview.loading || preview.error || !preview.data) return
    if (chosen.length === 0) { notify('请至少勾选一个清理类别', 'warning'); return }
    const snapshot = { categories: chosen, preview: preview.data, estimate: estimateTotal }
    setApproved(snapshot)
    if (chosen.some((c) => c.value === 'volumes')) setVolumeConfirm({
      title: '单独确认：清理数据卷（volumes）',
      objects: chosen.filter((c) => c.value === 'volumes').map((c) => `${c.label}：候选 ${c.candidates} 个，预计可回收 ${estimateText(c)}`),
      impact: '数据卷删除后数据永久丢失。「无容器引用」不等于数据不再需要。此类别默认不勾选，需单独确认；下一步仍需核对完整类别。',
      deletesData: true, confirmLabel: '已了解，继续核对类别', extra: '预览只有数量与估算，不是对象名单；执行可能部分成功。',
    })
    else setConfirm(buildConfirm(snapshot.categories, snapshot.estimate))
  }
  async function doRun() {
    if (!approved || runBusy || runActive) return
    const snapshot = approved, exact = snapshot.categories.map((c) => c.value)
    if (!exact.length) return
    setRunBusy(true)
    try {
      const r = await api.post<RunIdResp>('/api/cleanup/run', { categories: exact })
      setBefore(snapshot.preview); setBeforeEstimate(snapshot.estimate); setLastRun(null); setAfter(null); setAfterError('')
      setRunId(r.run_id); setRunActive(true)
      notify(`已提交清理 #${r.run_id}；具体类别：${exact.join(', ')}；完成后重新读取预览`, 'info')
    } catch (e) { notify(e instanceof Error ? e.message : '清理提交失败', 'error') }
    finally { setRunBusy(false); setApproved(null) }
  }
  async function refreshAfter() {
    setAfterLoading(true); setAfterError('')
    try { const d = await api.get<CleanupPreview>('/api/cleanup/preview'); preview.setData(d); setAfter(d) }
    catch (e) { setAfterError(e instanceof Error ? e.message : '执行后重新预览失败') }
    finally { setAfterLoading(false) }
  }
  const columns: Array<Column<CleanupCategory>> = [
    { key: 'select', title: '选择', render: (c) => <label className="check-row"><input type="checkbox" checked={selected.includes(c.value)} disabled={locked || preview.loading} onChange={() => toggle(c.value)} aria-label={`选择 ${c.label}`} /><span>{c.default && c.value !== 'volumes' ? '默认勾选' : '默认不勾'}</span></label> },
    { key: 'label', title: '类别', render: (c) => <><strong>{c.label}</strong><div className="cell-sub mono">{c.value}</div></>, sortValue: (c) => c.label },
    { key: 'candidates', title: '候选对象数', render: (c) => c.candidates, sortValue: (c) => c.candidates },
    { key: 'estimate', title: '预计可回收', render: (c) => estimateText(c) },
    { key: 'precise', title: '精确性', render: (c) => <span className={`tag ${c.precise ? 'tag-success' : 'tag-warning'}`}>{c.precise ? '后端标记精确' : '仅估算'}</span> },
    { key: 'note', title: '规则说明', render: (c) => <span className="text-muted">{c.note || '—'}</span> },
  ]

  return (
    <div className="page-body cleanup-page">
      <div className="page-head"><div><h1>空间清理</h1><p className="text-muted">真实候选数与估算；确认快照锁定具体类别，不扩大为全局 prune。数据卷默认不勾选。</p></div><div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={preview.loading || locked} onClick={preview.reload}>{preview.loading ? '读取中…' : '刷新预览'}</button></div></div>
      {preview.data?.warning && <div className="callout callout-warn">{preview.data.warning}</div>}
      {preview.error && preview.data && <div className="callout callout-danger">预览刷新失败：{preview.error.message}；以下为上次快照，执行按钮保持禁用。</div>}
      <div className="callout callout-danger"><strong>预计释放 ≠ 实际释放。</strong>预览不提供逐个对象名单，类别估算可能重叠；执行不是事务，可能部分成功。永久删除的实际对象与释放量以真实日志为准。</div>
      {preview.data && <section className="card-section"><h2>Docker 磁盘占用（非宿主机整个磁盘）</h2>{!preview.data.disk.available ? <StateBlock kind="empty" message="磁盘占用未知" /> : <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">镜像</div><div className="stat-value">{fmtBytes(preview.data.disk.images_bytes)}</div></div><div className="stat-card"><div className="stat-label">容器可写层</div><div className="stat-value">{fmtBytes(preview.data.disk.containers_bytes)}</div></div><div className="stat-card"><div className="stat-label">数据卷</div><div className="stat-value">{fmtBytes(preview.data.disk.volumes_bytes)}</div></div><div className="stat-card"><div className="stat-label">构建缓存</div><div className="stat-value">{fmtBytes(preview.data.disk.build_cache_bytes)}</div></div><div className="stat-card"><div className="stat-label">可回收估算</div><div className="stat-value">{fmtBytes(preview.data.disk.reclaimable_bytes)}</div></div>
      </div>}{preview.data.disk.note && <p className="text-muted small">{preview.data.disk.note}</p>}</section>}
      <section className="card-section"><h2>按类别选择与预览</h2><DataTable columns={columns} rows={preview.data?.categories ?? null} rowKey={(c) => c.value} loading={preview.loading} error={preview.error} onRetry={preview.reload} emptyText="暂无可清理类别" pageSize={20} />
        <div className="callout callout-info">已选 {chosen.length} 个：{chosen.length ? chosen.map((c) => `${c.label}(${c.candidates})`).join('、') : '（无）'}。类别预计合计：<strong>{estimateTotal.unknown ? '部分未知' : fmtBytes(estimateTotal.sum)}</strong>（估算，可能重叠）；volumes 会先单独确认。</div>
        <div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={locked || preview.loading} onClick={() => setSelected(categories.filter((c) => c.default && c.value !== 'volumes').map((c) => c.value))}>恢复默认勾选</button><button type="button" className="btn btn-primary btn-sm" disabled={locked || preview.loading || !!preview.error || !chosen.length || !preview.data} onClick={askRun}>{runBusy ? '提交中…' : runActive ? '清理执行中…' : afterLoading ? '完成，重新预览中…' : '确认所选类别并执行'}</button></div>
      </section>
      <LogPanel runId={runId} title="清理执行日志（真实逐项结果）" onDone={(r) => { setLastRun(r); setRunActive(false); void refreshAfter(); notify(`清理执行结束：${r.status}${r.error ? ` · ${r.error}` : ''}`, r.status === 'success' ? 'success' : 'warning') }} />
      {before && lastRun && <section className="card-section"><h2>执行前后对照（快照，不推断差额）</h2><dl className="kv-inline">
        <div className="detail-row"><dt>执行前整盘可回收估算</dt><dd>{fmtBytes(before.disk.available ? before.disk.reclaimable_bytes : null)}</dd></div><div className="detail-row"><dt>执行前已确认类别估算</dt><dd>{beforeEstimate?.unknown ? '部分未知' : fmtBytes(beforeEstimate?.sum)}</dd></div><div className="detail-row"><dt>执行后新预览的整盘估算</dt><dd>{afterLoading ? '正在读取真实预览…' : afterError ? '未知（读取失败）' : fmtBytes(after?.disk.available ? after.disk.reclaimable_bytes : null)}</dd></div><div className="detail-row"><dt>执行状态</dt><dd>{lastRun.status}</dd></div><div className="detail-row"><dt>完成时间</dt><dd>{fmtTime(lastRun.finished)}</dd></div><div className="detail-row"><dt>原错误原因</dt><dd className="text-danger">{lastRun.error || '—'}</dd></div>
      </dl>{afterError && <div className="callout callout-danger">执行后预览失败：{afterError}<button type="button" className="btn btn-secondary btn-xs" disabled={afterLoading} onClick={() => void refreshAfter()}>只重读预览</button></div>}<p className="text-muted small">这里保存本次确认前与执行后实际取得的快照；不是当前重新勾选类别的合计。实际释放量请查看日志。</p>{lastRun.status !== 'success' && <div className="callout callout-warn">执行未标记 success，已成功的部分不回滚；逐项失败原原因保留在日志。</div>}</section>}
      <ConfirmDialog spec={volumeConfirm} onCancel={() => { setVolumeConfirm(null); setApproved(null) }} onConfirm={() => { setVolumeConfirm(null); if (approved) setConfirm(buildConfirm(approved.categories, approved.estimate)) }} />
      <ConfirmDialog spec={confirm} busy={runBusy} onCancel={() => { setConfirm(null); setApproved(null) }} onConfirm={() => { setConfirm(null); void doRun() }} />
    </div>
  )
}
