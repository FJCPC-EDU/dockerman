import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, ApiError, type Run } from '../api'
import { fmtDuration, fmtTime, notify } from '../lib'
import StateBlock, { classifyError } from './StateBlock'
import StatusTag from './StatusTag'

// Terminal runs must notify their owner once per session, even if the panel
// remounts after a list refresh. Keyed by run id, surviving unmounts.
const reportedRuns = new Set<number>()

export default function LogPanel({ runId, title = '执行日志', onDone, onCancel, mount, compact = false, formatLog }: {
  runId: number | null
  title?: string
  onDone?: (run: Run) => void
  onCancel?: () => void
  mount?: HTMLElement | null
  compact?: boolean
  formatLog?: (log: string) => string
}) {
  const [run, setRun] = useState<Run | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [loading, setLoading] = useState(false)
  const [follow, setFollow] = useState(true)
  const [cancelBusy, setCancelBusy] = useState(false)
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  useEffect(() => {
    setRun(null)
    setError(null)
    setLoading(runId !== null)
    setCancelBusy(false)
    if (runId === null) return
    const id = runId
    let alive = true
    let doneCalled = reportedRuns.has(id)
    let timer = 0
    const poll = async () => {
      setLoading(true)
      try {
        const r = await api.get<Run>(`/api/runs/${encodeURIComponent(id)}`)
        if (!alive) return
        setRun(r)
        setError(null)
        setLoading(false)
        if (r.status !== 'running') {
          if (!doneCalled) { doneCalled = true; reportedRuns.add(id); doneRef.current?.(r) }
          return
        }
      } catch (e: unknown) {
        if (!alive) return
        setError(e instanceof ApiError ? e : new ApiError(0, String(e)))
        setLoading(false)
      }
      timer = window.setTimeout(poll, 1000)
    }
    void poll()
    return () => { alive = false; window.clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId])

  async function cancel() {
    if (cancelBusy || runId === null || !run || run.status !== 'running') return
    setCancelBusy(true)
    try {
      await api.post(`/api/runs/${encodeURIComponent(runId)}/cancel`)
      onCancel?.()
      notify('取消请求已发送，等待执行记录确认', 'info')
    } catch (e) { notify(e instanceof Error ? e.message : '取消请求未成功', 'error') }
    finally { setCancelBusy(false) }
  }

  // Keep polling even when the owning card is collapsed, filtered or paged away.
  if (runId === null || mount === null) return null
  const kind = run === null && loading ? 'loading' : classifyError(error)
  const logText = run?.log || (run?.status === 'running' ? '等待日志输出…' : '（无日志内容）')
  const panel = (
    <section className="log-panel" aria-label={title}>
      <div className="log-head">
        <h4>{title}</h4>
        <span className="mono text-muted">任务 ID：{runId}</span>
        {run && <StatusTag value={run.status} />}
        {run?.status === 'running' && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void cancel()} disabled={cancelBusy} aria-busy={cancelBusy}>{cancelBusy ? '请求中…' : '取消执行'}</button>
        )}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFollow((v) => !v)} aria-pressed={!follow}>
          {follow ? '暂停滚动' : '恢复滚动'}
        </button>
      </div>
      {run && (
        <dl className="log-meta">
          {!compact && <div><dt>来源</dt><dd>{run.source || '—'}</dd></div>}
          {!compact && <div><dt>类型 / 目标</dt><dd>{run.kind || '—'} / {run.target || '—'}</dd></div>}
          <div><dt>开始</dt><dd>{fmtTime(run.started)}</dd></div>
          <div><dt>结束</dt><dd>{fmtTime(run.finished)}</dd></div>
          <div><dt>耗时</dt><dd>{fmtDuration(run.started, run.finished)}</dd></div>
          {!compact && <div><dt>结果</dt><dd>{run.error || (run.status === 'running' ? '执行中…' : '—')}</dd></div>}
        </dl>
      )}
      {kind && <StateBlock kind={kind} message={error?.message} />}
      <pre className="log-body" ref={(el) => { if (el && follow) el.scrollTop = el.scrollHeight }}>
        {formatLog ? formatLog(logText) : logText}
      </pre>
      <div className="log-note">日志来自后端真实记录；敏感值由后端脱敏后展示。</div>
    </section>
  )
  return mount ? createPortal(panel, mount) : panel
}
