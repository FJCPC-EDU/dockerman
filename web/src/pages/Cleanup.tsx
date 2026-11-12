import { useEffect, useMemo, useState } from 'react'
import {
  api, type CleanupCategory, type CleanupPreview, type Run, type RunIdResp,
} from '../api'
import { fmtBytes, fmtTime, notify, useLoad } from '../lib'
import DataTable, { type Column } from '../components/DataTable'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import LogPanel from '../components/LogPanel'
import StateBlock from '../components/StateBlock'

function estimateText(c: CleanupCategory): string {
  if (c.estimate_bytes === null || c.estimate_bytes === undefined) return '未知'
  return `${fmtBytes(c.estimate_bytes)}${c.precise ? '' : '（估算）'}`
}

export default function Cleanup() {
  const preview = useLoad<CleanupPreview>(() => api.get<CleanupPreview>('/api/cleanup/preview'))
  const [selected, setSelected] = useState<string[]>([])
  const [initialized, setInitialized] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [volumeConfirm, setVolumeConfirm] = useState<ConfirmSpec | null>(null)
  const [runBusy, setRunBusy] = useState(false)
  const [runId, setRunId] = useState<number | null>(null)
  const [lastRun, setLastRun] = useState<Run | null>(null)
  const [before, setBefore] = useState<CleanupPreview | null>(null)

  const categories = preview.data?.categories ?? []

  useEffect(() => {
    if (!preview.data || initialized) return
    setSelected(preview.data.categories.filter((c) => c.default).map((c) => c.value))
    setInitialized(true)
  }, [preview.data, initialized])

  const chosen = useMemo(
    () => categories.filter((c) => selected.includes(c.value)),
    [categories, selected],
  )

  const estimateTotal = useMemo(() => {
    let sum = 0
    let unknown = false
    for (const c of chosen) {
      if (c.estimate_bytes === null || c.estimate_bytes === undefined) unknown = true
      else sum += c.estimate_bytes
    }
    return { sum, unknown }
  }, [chosen])

  function toggle(value: string) {
    setSelected((s) => s.includes(value) ? s.filter((x) => x !== value) : [...s, value])
  }

  function askRun() {
    if (chosen.length === 0) { notify('请至少勾选一个清理类别', 'warning'); return }
    setBefore(preview.data)
    if (chosen.some((c) => c.value === 'volumes')) {
      setVolumeConfirm({
        title: '单独确认：清理数据卷（volumes）',
        objects: chosen.filter((c) => c.value === 'volumes').map((c) => `${c.label}：候选 ${c.candidates} 个，预计可回收 ${estimateText(c)}`),
        impact: '数据卷删除后数据永久丢失、不可恢复。「无容器引用」不等于数据不再需要：停止的容器、Compose 重建、备份都可能仍在依赖。该类别默认不勾选，需要单独确认。',
        deletesData: true,
        confirmLabel: '已了解，继续勾选确认',
        extra: '卷清理无法精确预览，也不提供事务保证；部分成功时日志会记录逐项结果。',
      })
      return
    }
    setConfirm(buildConfirm())
  }

  function buildConfirm(): ConfirmSpec {
    return {
      title: '按已选类别执行空间清理',
      objects: chosen.map((c) => `${c.label}（${c.value}）：候选 ${c.candidates} 个，预计可回收 ${estimateText(c)}；规则：${c.note || '无'}`),
      impact: `仅对以上 ${chosen.length} 个具体类别执行，POST /api/cleanup/run 的 categories 与勾选完全一致，不会偷偷替换为全局 prune。删除对象数据不可恢复。`,
      deletesData: true,
      confirmLabel: '按已选类别执行',
      extra: `预计可回收合计：${estimateTotal.unknown ? '部分类别未知，无法给出完整合计' : fmtBytes(estimateTotal.sum)}（估算，非实际释放值）。预览无法精确到每个对象，也不保证事务性；可能部分成功、逐项失败。`,
    }
  }

  async function doRun() {
    if (chosen.length === 0) return
    setRunBusy(true)
    setLastRun(null)
    try {
      const exact = chosen.map((c) => c.value)
      const r = await api.post<RunIdResp>('/api/cleanup/run', { categories: exact })
      setRunId(r.run_id)
      notify(`已提交清理，任务 ID ${r.run_id}；类别：${exact.join(', ')}；持续查看日志直到完成`, 'info')
    } catch (e) { notify(e instanceof Error ? e.message : '清理提交失败', 'error') }
    finally { setRunBusy(false) }
  }

  const columns: Array<Column<CleanupCategory>> = [
    {
      key: 'select', title: '选择',
      render: (c) => (
        <label className="check-row">
          <input
            type="checkbox"
            checked={selected.includes(c.value)}
            onChange={() => toggle(c.value)}
            aria-label={`选择 ${c.label}`}
          />
          <span>{c.default ? '默认勾选' : '默认不勾'}</span>
        </label>
      ),
    },
    { key: 'label', title: '类别', render: (c) => <><strong>{c.label}</strong><div className="cell-sub mono">{c.value}</div></>, sortValue: (c) => c.label },
    { key: 'candidates', title: '候选对象数', render: (c) => <span>{c.candidates}</span>, sortValue: (c) => c.candidates },
    { key: 'estimate', title: '预计可回收', render: (c) => <span>{estimateText(c)}</span> },
    { key: 'precise', title: '精确性', render: (c) => c.precise ? <span className="tag tag-success">后端标记精确</span> : <span className="tag tag-warning">仅估算</span> },
    { key: 'note', title: '规则说明', render: (c) => <span className="text-muted">{c.note || '—'}</span> },
  ]

  return (
    <div className="page-body">
      <div className="page-head">
        <div>
          <h1>空间清理</h1>
          <p className="text-muted">只使用 /api/cleanup/preview 的真实估算与候选数；确认后按<strong>完全相同</strong>的类别提交，不扩大为全局 prune。</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={preview.reload}>刷新预览</button>
      </div>

      {preview.data?.warning && <div className="callout callout-warn">{preview.data.warning}</div>}
      <div className="callout callout-danger">
        <strong>预期管理：</strong>清理<strong>无法精确预览每个对象</strong>（预览接口只返回候选数量与估算字节数，不返回对象名单），也<strong>不保证事务性</strong>：可能部分成功、逐项失败，日志会记录真实结果。
        <strong>预计释放 ≠ 实际释放</strong>，实际释放以后端执行日志与重新预览为准。
      </div>

      {preview.data && (
        <section className="card-section">
          <h2>Docker 磁盘占用（非宿主机整个磁盘）</h2>
          {!preview.data.disk.available ? (
            <StateBlock kind="empty" message="磁盘占用数据不可用" />
          ) : (
            <div className="kv-grid">
              <div><span>镜像占用</span><strong>{fmtBytes(preview.data.disk.images_bytes)}</strong></div>
              <div><span>容器可写层</span><strong>{fmtBytes(preview.data.disk.containers_bytes)}</strong></div>
              <div><span>数据卷</span><strong>{fmtBytes(preview.data.disk.volumes_bytes)}</strong></div>
              <div><span>构建缓存</span><strong>{fmtBytes(preview.data.disk.build_cache_bytes)}</strong></div>
              <div><span>可回收估算</span><strong>{fmtBytes(preview.data.disk.reclaimable_bytes)}</strong></div>
            </div>
          )}
          {preview.data.disk.note && <p className="text-muted small">{preview.data.disk.note}</p>}
        </section>
      )}

      <section className="card-section">
        <h2>按类别选择与预览</h2>
        <DataTable
          columns={columns}
          rows={preview.data?.categories ?? null}
          rowKey={(c) => c.value}
          loading={preview.loading}
          error={preview.error}
          onRetry={preview.reload}
          emptyText="暂无可清理类别"
          pageSize={20}
        />
        <div className="callout callout-info">
          已选 {chosen.length} 个类别：{chosen.length ? chosen.map((c) => `${c.label}(${c.candidates})`).join('、') : '（无）'}。
          预计可回收合计：<strong>{estimateTotal.unknown ? '部分类别数值未知，不给出虚构合计' : fmtBytes(estimateTotal.sum)}</strong>（估算值）。
          volumes 默认不勾选，勾选后会先单独确认。
        </div>
        <div className="head-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelected(categories.filter((c) => c.default).map((c) => c.value))}>恢复默认勾选</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={runBusy || chosen.length === 0 || !preview.data} onClick={askRun}>
            {runBusy ? '提交中…' : '确认所选类别并执行'}
          </button>
        </div>
      </section>

      {before && lastRun && (
        <section className="card-section">
          <h2>执行结果对照</h2>
          <dl className="kv-inline">
            <div><dt>执行前预计可回收（整盘估算）</dt><dd>{fmtBytes(before.disk.reclaimable_bytes)}</dd></div>
            <div><dt>执行前已选类别预计合计</dt><dd>{estimateTotal.unknown ? '部分未知' : fmtBytes(estimateTotal.sum)}</dd></div>
            <div><dt>执行后重新预览可回收估算</dt><dd>{fmtBytes(preview.data?.disk.reclaimable_bytes ?? null)}</dd></div>
            <div><dt>任务状态</dt><dd>{lastRun.status}</dd></div>
            <div><dt>完成时间</dt><dd>{fmtTime(lastRun.finished)}</dd></div>
            <div><dt>后端错误</dt><dd>{lastRun.error || '—'}</dd></div>
          </dl>
          <p className="text-muted small">以上均为后端真实快照值，未做差额推断；<strong>实际释放空间请以下方真实执行日志为准</strong>。</p>
          {lastRun.status !== 'success' && (
            <div className="callout callout-warn">执行未标记为 success：可能部分成功或逐项失败，请查看日志中的逐项结果（失败不改变已成功的部分）。</div>
          )}
        </section>
      )}

      <LogPanel
        runId={runId}
        title="清理执行日志（真实逐项结果）"
        onDone={(r) => {
          setLastRun(r)
          preview.reload()
          notify(`清理执行结束：${r.status}${r.error ? ` · ${r.error}` : ''}`, r.status === 'success' ? 'success' : 'warning')
        }}
      />

      <ConfirmDialog
        spec={volumeConfirm}
        onCancel={() => { setVolumeConfirm(null) }}
        onConfirm={() => { setVolumeConfirm(null); setConfirm(buildConfirm()) }}
      />
      <ConfirmDialog
        spec={confirm}
        busy={runBusy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => { setConfirm(null); void doRun() }}
      />
    </div>
  )
}
