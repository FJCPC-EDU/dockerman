import { useEffect, useMemo, useState } from 'react'
import { api, type CleanupCategory, type CleanupObject, type CleanupPreview, type CleanupTarget, type Run, type RunIdResp } from '../api'
import { fmtCleanupBytes, fmtCleanupLog } from '../cleanup-size'
import { fmtNum, fmtTime, notify, useLoad } from '../lib'
import Copyable from '../components/Copyable'
import './enhancements.css'
import DataTable, { type Column } from '../components/DataTable'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import LogPanel from '../components/LogPanel'
import StateBlock from '../components/StateBlock'

export function cleanupCategoryAvailable(c: CleanupCategory): boolean { return c.available === true && Array.isArray(c.objects) }
function estimateText(c: CleanupCategory): string { return cleanupCategoryAvailable(c) ? `${fmtCleanupBytes(c.estimate_bytes)}${c.estimate_bytes !== null && !c.precise ? '（估算）' : ''}` : '未知' }
export function cleanupObjectText(o: CleanupObject): string {
  return `${o.name || o.id} · ID ${o.id || '未知'} · 类型 ${o.type || '未知'} · 大小 ${fmtCleanupBytes(o.size)} · 项目 ${o.project || '无'} · 状态 ${o.state || '未知'}${o.note ? ` · ${o.note}` : ''}`
}
export function cleanupConfirmObjects(items: CleanupCategory[]): string[] {
  const lines: string[] = [], seen = new Set<string>()
  for (const c of items) {
    lines.push(`${c.label}（${c.value}）：候选 ${cleanupCategoryAvailable(c) ? fmtNum(c.candidates) : '未知'} 个，预计可回收 ${estimateText(c)}；规则：${c.note || '无'}`)
    if (!cleanupCategoryAvailable(c)) { lines.push('对象明细未知，请重新预览'); continue }
    for (const o of c.objects ?? []) {
      const type = c.value === 'dangling_images' || c.value === 'unused_images' ? 'image' : o.type
      const key = `${type}:${o.id}`
      if (seen.has(key)) continue
      seen.add(key); lines.push(`  ${cleanupObjectText(o)}`)
    }
  }
  return lines
}
export function cleanupTargets(items: CleanupCategory[]): CleanupTarget[] {
  const seen = new Set<string>(), targets: CleanupTarget[] = []
  for (const category of items) for (const object of category.objects ?? []) {
    if (!object.id) continue
    const type = category.value === 'dangling_images' || category.value === 'unused_images' ? 'image' : object.type
    const key = `${type}:${object.id}`
    if (seen.has(key)) continue
    seen.add(key); targets.push({ category: category.value, id: object.id })
  }
  return targets
}

export default function Cleanup() {
  const preview = useLoad<CleanupPreview>(() => api.get<CleanupPreview>('/api/cleanup/preview'))
  const [selected, setSelected] = useState<string[]>([])
  const [initialized, setInitialized] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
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
    setSelected((preview.data.categories ?? []).filter((c) => c.default && c.value !== 'volumes' && cleanupCategoryAvailable(c)).map((c) => c.value)); setInitialized(true)
  }, [preview.data, initialized])
  const chosen = useMemo(() => categories.filter((c) => selected.includes(c.value)), [categories, selected])
  const estimateTotal = useMemo(() => {
    let sum = 0, unknown = false
    for (const c of chosen) {
      if (!cleanupCategoryAvailable(c) || c.estimate_bytes === null || c.estimate_bytes === undefined || !Number.isFinite(c.estimate_bytes) || c.estimate_bytes < 0) unknown = true
      else sum += c.estimate_bytes
    }
    return { sum, unknown }
  }, [chosen])
  function toggle(value: string) {
    const category = categories.find((c) => c.value === value)
    if (!locked && !preview.loading && category && (selected.includes(value) || cleanupCategoryAvailable(category))) setSelected((s) => s.includes(value) ? s.filter((x) => x !== value) : [...s, value])
  }
  function buildConfirm(items: CleanupCategory[], estimate: { sum: number; unknown: boolean }): ConfirmSpec {
    return {
      title: '按已确认类别执行空间清理',
      objects: cleanupConfirmObjects(items),
      impact: `提交 ${items.length} 个类别，共 ${cleanupTargets(items).length} 个去重对象 ID；执行前会再次检查对象状态。删除对象的数据将永久丢失。`,
      deletesData: true, confirmLabel: '按以上类别执行',
      extra: `确认快照中的预计合计：${estimate.unknown ? '部分类别未知' : fmtCleanupBytes(estimate.sum)}（估算，类别可能重叠，并非实际释放量）。执行只处理以上预览 ID 中仍符合条件的对象；预览后新增或已变化的对象会跳过，逐项结果以日志为准。`,
    }
  }
  function askRun() {
    if (locked || preview.loading || preview.error || !preview.data) return
    if (chosen.length === 0) { notify('请至少勾选一个清理类别', 'warning'); return }
    if (chosen.some((c) => !cleanupCategoryAvailable(c))) { notify('所选类别的候选明细未知，请刷新预览后核对；本次未提交清理', 'warning'); return }
    const snapshot = { categories: chosen, preview: preview.data, estimate: estimateTotal }
    setApproved(snapshot)
    if (chosen.some((c) => c.value === 'volumes')) setVolumeConfirm({
      title: '单独确认：清理数据卷（volumes）',
      objects: cleanupConfirmObjects(chosen.filter((c) => c.value === 'volumes')),
      impact: '数据卷删除后数据永久丢失。「无容器引用」不等于数据不再需要。此类别默认不勾选，需单独确认；下一步仍需核对完整类别。',
      deletesData: true, confirmLabel: '已了解，继续核对类别', extra: '以上为当前候选对象快照；执行前引用关系可能变化，逐项结果以日志为准，可能部分成功。',
    })
    else setConfirm(buildConfirm(snapshot.categories, snapshot.estimate))
  }
  async function doRun() {
    if (!approved || runBusy || runActive) return
    const snapshot = approved, exact = snapshot.categories.map((c) => c.value), targets = cleanupTargets(snapshot.categories)
    if (!exact.length) return
    setRunBusy(true)
    try {
      const r = await api.post<RunIdResp>('/api/cleanup/run', { categories: exact, targets })
      setBefore(snapshot.preview); setBeforeEstimate(snapshot.estimate); setLastRun(null); setAfter(null); setAfterError('')
      setRunId(r.run_id); setRunActive(true)
      notify(`已提交清理 #${r.run_id}；类别：${exact.join(', ')}；确认对象 ${targets.length} 个；完成后重新读取预览`, 'info')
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
    { key: 'select', title: '选择', render: (c) => <label className="check-row"><input type="checkbox" checked={selected.includes(c.value)} disabled={locked || preview.loading || (!cleanupCategoryAvailable(c) && !selected.includes(c.value))} onChange={() => toggle(c.value)} aria-label={`选择 ${c.label}`} /><span>{c.default && c.value !== 'volumes' ? '默认勾选' : '默认不勾'}</span></label> },
    { key: 'label', title: '类别', render: (c) => <><strong>{c.label}</strong><div className="cell-sub mono">{c.value}</div></>, sortValue: (c) => c.label },
    { key: 'candidates', title: '候选对象数', render: (c) => cleanupCategoryAvailable(c) ? fmtNum(c.candidates) : <span className="tag tag-warning">未知</span>, sortValue: (c) => cleanupCategoryAvailable(c) ? c.candidates : null },
    { key: 'estimate', title: '预计可回收', render: (c) => estimateText(c) },
    { key: 'precise', title: '精确性', render: (c) => <span className={`tag ${cleanupCategoryAvailable(c) && c.precise ? 'tag-success' : 'tag-warning'}`}>{!cleanupCategoryAvailable(c) ? '明细未知' : c.precise ? '后端标记精确' : '仅估算'}</span> },
    { key: 'note', title: '规则说明', render: (c) => <span className="text-muted cell-wrap">{c.note || '—'}</span> },
  ]
  const expandedCategory = categories.find((c) => c.value === expanded)
  const objectColumns: Array<Column<CleanupObject>> = [
    { key: 'name', title: '名称 / ID', render: (o) => <><strong>{o.name || o.id || '未知'}</strong><div className="cell-sub"><Copyable value={o.id || '未知'} /></div></>, sortValue: (o) => o.name || o.id },
    { key: 'type', title: '类型', render: (o) => o.type || '未知', sortValue: (o) => o.type },
    { key: 'size', title: '大小', render: (o) => fmtCleanupBytes(o.size), sortValue: (o) => o.size },
    { key: 'project', title: '关联项目', render: (o) => <Copyable value={o.project || '无'} />, sortValue: (o) => o.project },
    { key: 'state', title: '状态', render: (o) => o.state || '未知', sortValue: (o) => o.state },
    { key: 'note', title: '备注', render: (o) => <span className="text-muted cell-wrap">{o.note || '—'}</span> },
  ]

  return (
    <div className="page-body cleanup-page">
      <div className="page-head"><div><h1>空间清理</h1><p className="text-muted">真实候选数与估算；确认快照锁定具体类别，不扩大为全局 prune。数据卷默认不勾选。</p></div><div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={preview.loading || locked} onClick={preview.reload}>{preview.loading ? '读取中…' : '刷新预览'}</button></div></div>
      {preview.data?.warning && <div className="callout callout-warn">{preview.data.warning}</div>}
      {preview.error && preview.data && <div className="callout callout-danger">预览刷新失败：{preview.error.message}；以下为上次快照，执行按钮保持禁用。</div>}
      <div className="callout callout-danger"><strong>预计释放 ≠ 实际释放。</strong>点击类别行即可核对对象 ID；确认时提交当前名单，执行会重检引用并跳过状态变化对象，类别估算可能重叠。实际删除名单以逐项日志为准。</div>
      {preview.data && <section className="card-section"><h2>Docker 磁盘占用（非宿主机整个磁盘）</h2>{!preview.data.disk.available ? <StateBlock kind="empty" message="磁盘占用未知" /> : <div className="stat-grid">
         <div className="stat-card"><div className="stat-label">镜像</div><div className="stat-value">{fmtCleanupBytes(preview.data.disk.images_bytes)}</div></div><div className="stat-card"><div className="stat-label">容器可写层</div><div className="stat-value">{fmtCleanupBytes(preview.data.disk.containers_bytes)}</div></div><div className="stat-card"><div className="stat-label">数据卷</div><div className="stat-value">{fmtCleanupBytes(preview.data.disk.volumes_bytes)}</div></div><div className="stat-card"><div className="stat-label">构建缓存</div><div className="stat-value">{fmtCleanupBytes(preview.data.disk.build_cache_bytes)}</div></div><div className="stat-card"><div className="stat-label">可回收估算</div><div className="stat-value">{fmtCleanupBytes(preview.data.disk.reclaimable_bytes)}</div></div>
      </div>}{preview.data.disk.note && <p className="text-muted small">{preview.data.disk.note}</p>}</section>}
      <section className="card-section"><h2>按类别选择与预览</h2><DataTable columns={columns} rows={preview.data?.categories ?? null} rowKey={(c) => c.value} loading={preview.loading} error={preview.error} onRetry={preview.reload} emptyText="暂无可清理类别" pageSize={20} tableKey="cleanup-categories" onRowClick={(c) => setExpanded((v) => v === c.value ? null : c.value)} />
        {expandedCategory && <section className="cleanup-object-details" id="cleanup-object-details" aria-label={`${expandedCategory.label}对象明细`}><div className="page-head"><h3>{expandedCategory.label} · 候选对象明细</h3><button type="button" className="btn btn-secondary btn-xs" onClick={() => setExpanded(null)}>关闭明细</button></div><p className="text-muted small">按当前候选快照展示，执行时重新评估；空的关联项目表示无项目。大小 null 表示未知。</p>{!cleanupCategoryAvailable(expandedCategory) ? <StateBlock kind="error" message={`对象明细未知：${expandedCategory.note || '后端未取得候选对象，请重新读取预览'}`} onRetry={preview.reload} /> : <DataTable tableKey="cleanup-objects" columns={objectColumns} rows={expandedCategory.objects ?? []} rowKey={(o) => `${o.type}:${o.id}`} searchText={(o) => cleanupObjectText(o)} emptyText="已取得真实预览：当前无候选对象" pageSize={20} />}</section>}
         <div className="callout callout-info">已选 {chosen.length} 个：{chosen.length ? chosen.map((c) => `${c.label}(${cleanupCategoryAvailable(c) ? fmtNum(c.candidates) : '未知'})`).join('、') : '（无）'}。类别预计合计：<strong>{estimateTotal.unknown ? '部分未知' : fmtCleanupBytes(estimateTotal.sum)}</strong>（估算，可能重叠）；volumes 会先单独确认。</div>
        <div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={locked || preview.loading} onClick={() => setSelected(categories.filter((c) => c.default && c.value !== 'volumes' && cleanupCategoryAvailable(c)).map((c) => c.value))}>恢复默认勾选</button><button type="button" className="btn btn-primary btn-sm" disabled={locked || preview.loading || !!preview.error || !chosen.length || !preview.data || chosen.some((c) => !cleanupCategoryAvailable(c))} onClick={askRun}>{runBusy ? '提交中…' : runActive ? '清理执行中…' : afterLoading ? '完成，重新预览中…' : '确认所选类别并执行'}</button></div>
      </section>
      <LogPanel runId={runId} title="清理执行日志（真实逐项结果）" formatLog={fmtCleanupLog} onDone={(r) => { setLastRun(r); setRunActive(false); void refreshAfter(); notify(`清理执行结束：${r.status}${r.error ? ` · ${r.error}` : ''}`, r.status === 'success' ? 'success' : 'warning') }} />
      {before && lastRun && <section className="card-section"><h2>执行前后对照（快照，不推断差额）</h2><dl className="kv-inline">
         <div className="detail-row"><dt>执行前整盘可回收估算</dt><dd>{fmtCleanupBytes(before.disk.available ? before.disk.reclaimable_bytes : null)}</dd></div><div className="detail-row"><dt>执行前已确认类别估算</dt><dd>{beforeEstimate?.unknown ? '部分未知' : fmtCleanupBytes(beforeEstimate?.sum)}</dd></div><div className="detail-row"><dt>执行后新预览的整盘估算</dt><dd>{afterLoading ? '正在读取真实预览…' : afterError ? '未知（读取失败）' : fmtCleanupBytes(after?.disk.available ? after.disk.reclaimable_bytes : null)}</dd></div><div className="detail-row"><dt>执行状态</dt><dd>{lastRun.status}</dd></div><div className="detail-row"><dt>完成时间</dt><dd>{fmtTime(lastRun.finished)}</dd></div><div className="detail-row"><dt>原错误原因</dt><dd className="text-danger">{lastRun.error || '—'}</dd></div>
      </dl>{afterError && <div className="callout callout-danger">执行后预览失败：{afterError}<button type="button" className="btn btn-secondary btn-xs" disabled={afterLoading} onClick={() => void refreshAfter()}>只重读预览</button></div>}<p className="text-muted small">这里保存本次确认前与执行后实际取得的快照；不是当前重新勾选类别的合计。实际释放量请查看日志。</p>{lastRun.status !== 'success' && <div className="callout callout-warn">执行未标记 success，已成功的部分不回滚；逐项失败原原因保留在日志。</div>}</section>}
      <ConfirmDialog spec={volumeConfirm} onCancel={() => { setVolumeConfirm(null); setApproved(null) }} onConfirm={() => { setVolumeConfirm(null); if (approved) setConfirm(buildConfirm(approved.categories, approved.estimate)) }} />
      <ConfirmDialog spec={confirm} busy={runBusy} onCancel={() => { setConfirm(null); setApproved(null) }} onConfirm={() => { setConfirm(null); void doRun() }} />
    </div>
  )
}
