import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  api, qs, seg, ApiError, type ContainerDetailResp, type ContainerLogsResp,
  type ContainerOpResp, type ContainerRow, type ContainerStatsResp, type ContainersResp,
} from '../api'
import { fmtBytes, fmtPercent, fmtTime, jsonText, notify, useLoad } from '../lib'
import DataTable, { type Column, type TableFilter } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import Drawer, { DetailRow, DetailSection } from '../components/Drawer'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import StateBlock, { classifyError } from '../components/StateBlock'
import './containers.css'

const STATES = [
  { value: 'running', label: '运行中' }, { value: 'exited', label: '已退出' },
  { value: 'paused', label: '已暂停' }, { value: 'created', label: '已创建' },
  { value: 'restarting', label: '重启中' }, { value: 'dead', label: '异常' },
]

type StatsSnapshot = { sample: ContainerStatsResp | null; sampledAt: number | null; error: string; stale: boolean }

export default function Containers() {
  const list = useLoad<ContainersResp>(() => api.get<ContainersResp>('/api/containers'))
  const listError = list.error ?? (list.data && (!list.data.connected || list.data.error) ? new ApiError(503, list.data.error || 'Docker 未连接') : null)
  const [params] = useSearchParams()
  const requestedId = params.get('id')
  const [detailId, setDetailId] = useState<string | null>(requestedId)
  const [detail, setDetail] = useState<ContainerDetailResp | null>(null)
  const [detailError, setDetailError] = useState<ApiError | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTick, setDetailTick] = useState(0)
  const [logId, setLogId] = useState<string | null>(null)
  const [logLines, setLogLines] = useState<string[]>([])
  const [logError, setLogError] = useState<ApiError | null>(null)
  const [logLoading, setLogLoading] = useState(false)
  const [logTick, setLogTick] = useState(0)
  const [tail, setTail] = useState(200)
  const [timestamps, setTimestamps] = useState(true)
  const [pauseScroll, setPauseScroll] = useState(false)
  const [follow, setFollow] = useState(false)
  const logRef = useRef<HTMLPreElement>(null)
  const [stats, setStats] = useState<Record<string, StatsSnapshot>>({})
  const statsRound = useRef<Promise<void> | null>(null)
  const statsKey = JSON.stringify((list.data?.containers ?? []).map((c) => [c.id, c.state]).sort((a, b) => a[0].localeCompare(b[0])))
  const canSample = !!list.data?.connected && !listError
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [confirmAction, setConfirmAction] = useState<(() => void) | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { setDetailId(requestedId) }, [requestedId])
  useEffect(() => {
    setDetail(null); setDetailError(null)
    if (detailId === null) { setDetailLoading(false); return }
    let alive = true
    setDetailLoading(true)
    api.get<ContainerDetailResp>(`/api/containers/${seg(detailId)}`)
      .then((d) => { if (alive) { setDetail(d); setDetailLoading(false) } })
      .catch((e: unknown) => {
        if (alive) { setDetailError(e instanceof ApiError ? e : new ApiError(0, e instanceof Error ? e.message : String(e))); setDetailLoading(false) }
      })
    return () => { alive = false }
  }, [detailId, detailTick])

  useEffect(() => {
    if (logId === null) return
    let alive = true
    let timer = 0
    const poll = async () => {
      setLogLoading(true)
      try {
        const r = await api.get<ContainerLogsResp>(`/api/containers/${seg(logId)}/logs${qs({ tail, timestamps: timestamps ? 1 : 0 })}`)
        if (alive) { setLogLines(r.lines ?? []); setLogError(null) }
      } catch (e) {
        if (alive) setLogError(e instanceof ApiError ? e : new ApiError(0, e instanceof Error ? e.message : String(e)))
      } finally {
        if (alive) { setLogLoading(false); if (follow) timer = window.setTimeout(poll, 2000) }
      }
    }
    void poll()
    return () => { alive = false; window.clearTimeout(timer) }
  }, [logId, tail, timestamps, follow, logTick])

  useEffect(() => {
    if (!pauseScroll && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [logLines, pauseScroll])

  useEffect(() => {
    const rows = list.data?.containers ?? []
    const ids = rows.filter((c) => c.state === 'running').map((c) => c.id)
    setStats((prev) => Object.fromEntries(rows.filter((c) => prev[c.id]).map((c) => [c.id, { ...prev[c.id], stale: true }])))
    let alive = true
    let timer = 0
    const poll = async () => {
      let next = 0
      await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
        while (alive && next < ids.length) {
          const id = ids[next++]
          try {
            const sample = await api.get<ContainerStatsResp>(`/api/containers/${seg(id)}/stats`)
            if (sample.available !== true || sample.error) throw new Error(sample.error || '统计暂不可用')
            if (alive) setStats((prev) => ({ ...prev, [id]: { sample, sampledAt: Date.now() / 1000, error: '', stale: false } }))
          } catch (e) {
            if (alive) setStats((prev) => ({ ...prev, [id]: { sample: prev[id]?.sample ?? null, sampledAt: prev[id]?.sampledAt ?? null, error: e instanceof Error ? e.message : String(e), stale: true } }))
          }
        }
      }))
      if (alive) timer = window.setTimeout(start, 3000)
    }
    const start = async () => {
      // api.get has no abort option; let a cancelled round settle before starting another.
      await statsRound.current
      if (alive) statsRound.current = poll()
    }
    // StrictMode's setup/cleanup replay cancels this timer before any request starts.
    if (canSample && ids.length) timer = window.setTimeout(start, 0)
    return () => { alive = false; window.clearTimeout(timer) }
    // Only ids/state and connection changes restart polling, not array identity or renders.
  }, [statsKey, canSample])

  function openLogs(c: ContainerRow) {
    setLogLines([]); setLogError(null); setLogLoading(true)
    setLogId(c.id); setFollow(true); setLogTick((t) => t + 1)
  }

  async function op(c: ContainerRow, operation: string, force = false) {
    if (busy || c.protected) return
    setBusy(true)
    try {
      const r = await api.post<ContainerOpResp>(`/api/containers/${seg(c.id)}/op`, { op: operation, force })
      if (!r.ok) { notify(r.error || '操作未成功', 'error'); return }
      notify(`容器 ${c.name}：${operation} 已执行`, 'success')
      list.reload()
      if (operation === 'remove') {
        setDetailId((id) => id === c.id || (id === detailId && detail?.detail.id === c.id) ? null : id)
        setLogId((id) => id === c.id ? null : id)
      } else {
        setDetailTick((t) => t + 1); setLogTick((t) => t + 1)
      }
    } catch (e) { notify(e instanceof Error ? e.message : '操作失败', 'error') }
    finally { setBusy(false) }
  }

  function askRemove(c: ContainerRow) {
    const active = ['running', 'paused', 'restarting'].includes(c.state)
    setConfirm({
      title: active ? '强制删除活动容器' : '删除容器',
      objects: [`${c.name}（ID ${c.short_id || c.id}，镜像 ${c.image}，状态 ${c.status || c.state}）`],
      impact: active ? '将使用 force=true 强制停止并移除容器；容器可写层数据将丢失。' : '移除容器定义与可写层；保留镜像与数据卷（volume）。',
      deletesData: true, confirmLabel: active ? '强制删除' : '删除容器',
      extra: c.project ? `Compose 项目 ${c.project} 的配置仍保留，后续部署可能重建该容器。` : undefined,
    })
    setConfirmAction(() => () => void op(c, 'remove', active))
  }

  const stateFilters: Array<TableFilter<ContainerRow>> = [
    { key: 'state', label: '状态', options: STATES, apply: (c, v) => c.state === v },
    { key: 'protected', label: '保护', options: [{ value: 'yes', label: 'dockerman 自身' }, { value: 'no', label: '普通容器' }], apply: (c, v) => v === 'yes' ? c.protected : !c.protected },
  ]
  const columns: Array<Column<ContainerRow>> = [
    { key: 'name', title: '名称', render: (c) => <><strong>{c.name}</strong><div className="cell-sub"><Copyable value={c.short_id || c.id} truncate={12} /></div></>, sortValue: (c) => c.name },
    { key: 'image', title: '镜像', render: (c) => <Copyable value={c.image} truncate={30} /> },
    { key: 'state', title: '状态', render: (c) => <div className="cell-stack"><StatusTag value={c.state} /><span className="text-muted small">{c.status || '—'}</span></div>, sortValue: (c) => c.state },
    { key: 'health', title: '健康', render: (c) => c.health ? <StatusTag value={c.health} label={c.health} /> : <span className="text-muted">—</span> },
    { key: 'project', title: 'Compose', render: (c) => c.project ? <Link className="link-btn" to={`/compose${qs({ project: c.project })}`} onClick={(e) => e.stopPropagation()}>{c.project}{c.service ? ` / ${c.service}` : ''}</Link> : <span className="text-muted">—</span> },
    { key: 'ports', title: '端口', render: (c) => c.ports?.length ? <span>{c.ports.length} 条映射</span> : <span className="text-muted">—</span> },
    { key: 'created', title: '创建时间', render: (c) => fmtTime(c.created), sortValue: (c) => c.created },
    { key: 'protected', title: '保护', render: (c) => c.protected ? <span className="tag tag-warning">dockerman 自身</span> : <span className="text-muted">否</span> },
    { key: 'actions', title: '操作', render: (c) => (
      <div className="row-actions container-actions" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="btn btn-secondary btn-xs" onClick={() => setDetailId(c.id)}>详情</button>
        <button type="button" className="btn btn-secondary btn-xs" onClick={() => openLogs(c)}>日志</button>
        {c.protected ? <span className="text-muted small">受保护</span> : <>
          {['exited', 'created'].includes(c.state) ? <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => void op(c, 'start')}>启动</button>
            : ['running', 'paused', 'restarting'].includes(c.state) ? <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => void op(c, 'stop')}>停止</button> : null}
          <button type="button" className="btn btn-secondary btn-xs" disabled={busy || c.state === 'dead' || c.state === 'removing'} onClick={() => void op(c, 'restart')}>重启</button>
          <button type="button" className="btn btn-danger btn-xs" disabled={busy} onClick={() => askRemove(c)}>删除</button>
        </>}
      </div>
    ) },
  ]

  const statsColumns: Array<Column<ContainerRow>> = [
    { key: 'name', title: '容器', render: (c) => <strong>{c.name}</strong>, sortValue: (c) => c.name },
    { key: 'cpu', title: 'CPU', render: (c) => fmtPercent(stats[c.id]?.sample?.cpu_percent, 2) },
    { key: 'memory', title: '内存 / 上限', render: (c) => {
      const s = stats[c.id]?.sample
      return <><span className="container-stats-value">{fmtBytes(s?.mem_bytes)} / {fmtBytes(s?.mem_limit)}</span><div className="cell-sub">{fmtPercent(s && s.mem_bytes !== null && s.mem_limit !== null && s.mem_limit > 0 ? s.mem_bytes / s.mem_limit * 100 : null)}</div></>
    } },
    { key: 'network', title: '网络 ↓ 接收 / ↑ 发送', render: (c) => <span className="container-stats-value">{fmtBytes(stats[c.id]?.sample?.net_rx)} / {fmtBytes(stats[c.id]?.sample?.net_tx)}</span> },
    { key: 'io', title: '磁盘读取 / 写入', render: (c) => <span className="container-stats-value">{fmtBytes(stats[c.id]?.sample?.io_read)} / {fmtBytes(stats[c.id]?.sample?.io_write)}</span> },
    { key: 'sample', title: '采样状态', render: (c) => {
      const s = stats[c.id]
      const unavailable = !canSample || c.state !== 'running'
      const stale = s?.sample && (unavailable || s.stale || s.error)
      const message = !canSample ? '暂不可用：容器列表未就绪' : c.state !== 'running' ? '暂不可用（非运行中）' : s?.error ? `读取失败：${s.error}` : s?.stale || !s?.sample ? '等待采样' : '最新快照'
      return <div className="cell-stack"><span className={s?.error && !unavailable ? 'text-danger small' : 'text-muted small'}>{stale ? '旧快照 · ' : ''}{message}</span>{s?.sampledAt && <span className="text-muted small">{fmtTime(s.sampledAt)}</span>}</div>
    } },
  ]

  return (
    <div className="page-body containers-page">
      <div className="page-head">
        <div><h1>容器</h1><p className="text-muted">{list.loading && !list.data ? '正在读取 Docker…' : list.data?.connected ? 'Docker 已连接' : 'Docker 未连接'}。dockerman 自身容器受保护；Compose 容器的端口请在所属项目配置中修改。</p></div>
        <button type="button" className="btn btn-secondary btn-sm" disabled={list.loading} onClick={list.reload}>{list.loading ? '刷新中…' : '刷新'}</button>
      </div>
      <section className="card-section">
        <h2>容器列表</h2>
        <DataTable columns={columns} rows={list.data?.containers ?? null} rowKey={(c) => c.id} loading={list.loading} error={listError} onRetry={list.reload}
          searchText={(c) => `${c.name} ${c.id} ${c.image} ${c.state} ${c.status} ${c.project} ${c.service}`} searchPlaceholder="搜索名称 / ID / 镜像 / 项目" filters={stateFilters} onRowClick={(c) => setDetailId(c.id)} emptyText="暂无容器" />
      </section>
      <section className="card-section container-stats" aria-labelledby="container-stats-heading">
        <h2 id="container-stats-heading">实时资源统计</h2>
        <p className="text-muted small">自动采样运行中容器（含受保护容器），每轮完成 3 秒后刷新；网络与磁盘是累计字节。读取失败或停止运行时保留并标记旧快照。</p>
        <DataTable columns={statsColumns} rows={list.data?.containers ?? null} rowKey={(c) => c.id} loading={list.loading} error={listError} onRetry={list.reload}
          caption="各容器真实资源统计，网络及磁盘为累计字节" emptyText="暂无容器统计" />
      </section>

      <Drawer open={detailId !== null} title="容器详情" onClose={() => setDetailId(null)} wide>
        {detailLoading ? <StateBlock kind="loading" /> : detailError ? <StateBlock kind={classifyError(detailError) ?? 'error'} message={detailError.message} onRetry={() => setDetailTick((t) => t + 1)} /> : detail ? <>
          {detail.protected && <div className="callout callout-warn">这是 dockerman 自身容器，操作已禁用。</div>}
          <DetailSection title="基本信息"><dl>
            <DetailRow label="ID"><Copyable value={detail.detail.id} /></DetailRow>
            <DetailRow label="名称"><Copyable value={detail.detail.name} /></DetailRow>
            <DetailRow label="镜像">{detail.detail.image}</DetailRow>
            <DetailRow label="状态"><StatusTag value={detail.detail.state} /> {detail.detail.status}</DetailRow>
            <DetailRow label="健康">{detail.detail.health || '—'}</DetailRow>
            <DetailRow label="创建时间">{fmtTime(detail.detail.created)}</DetailRow>
            <DetailRow label="启动命令"><Copyable value={detail.detail.command || '—'} truncate={40} /></DetailRow>
            <DetailRow label="Compose 归属">{detail.compose_project ? <Link className="link-btn" to={`/compose${qs({ project: detail.compose_project })}`}>打开项目 {detail.compose_project} →</Link> : <span className="text-muted">非 Compose 管理</span>}</DetailRow>
          </dl></DetailSection>
          <div className="two-col">
            <DetailSection title="环境变量（已脱敏）">{detail.env?.length ? <div className="kv-list">{detail.env.map((e, i) => <div key={`${e.key}-${i}`}><code className="mono">{e.key}</code><span className="mono">{e.value_masked}</span></div>)}</div> : <StateBlock kind="empty" message="无环境变量" />}</DetailSection>
            <DetailSection title="标签">{Object.keys(detail.labels ?? {}).length ? <div className="kv-list">{Object.entries(detail.labels).map(([k, v]) => <div key={k}><code className="mono">{k}</code><span>{v}</span></div>)}</div> : <StateBlock kind="empty" message="无标签" />}</DetailSection>
          </div>
          <DetailSection title="挂载"><pre className="log-body static-log">{jsonText(detail.mounts)}</pre></DetailSection>
          <div className="two-col">
            <DetailSection title="网络"><pre className="log-body static-log">{jsonText(detail.networks)}</pre></DetailSection>
            <DetailSection title="端口"><pre className="log-body static-log">{jsonText(detail.ports)}</pre></DetailSection>
          </div>
          <DetailSection title="重启策略"><pre className="log-body static-log">{jsonText(detail.restart_policy)}</pre></DetailSection>
        </> : <StateBlock kind="empty" />}
      </Drawer>

      <Drawer open={logId !== null} title="容器日志" onClose={() => { setLogId(null); setFollow(false) }} wide>
        <div className="log-controls">
          <label className="inline-field">尾部行数<input type="number" className="input input-xs" min={10} max={5000} value={tail} onChange={(e) => setTail(Math.min(5000, Math.max(10, Math.trunc(Number(e.target.value)) || 10)))} /></label>
          <label className="check-row"><input type="checkbox" checked={timestamps} onChange={(e) => setTimestamps(e.target.checked)} /><span>显示时间戳</span></label>
          <label className="check-row"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /><span>实时跟随（2s）</span></label>
          <label className="check-row"><input type="checkbox" checked={pauseScroll} onChange={(e) => setPauseScroll(e.target.checked)} /><span>暂停滚动</span></label>
          <button type="button" className="btn btn-secondary btn-sm" disabled={logLoading} onClick={() => setLogTick((t) => t + 1)}>{logLoading ? '读取中…' : '立即刷新'}</button>
        </div>
        {logError && <div className="callout callout-danger">日志读取失败：{logError.message}；{follow ? '继续重试，以下为上次内容' : '可点击立即刷新重试'}</div>}
        {logLoading && logLines.length === 0 ? <StateBlock kind="loading" /> : <pre className="log-body" ref={logRef}>{logLines.length ? logLines.join('\n') : '（无日志内容）'}</pre>}
        <p className="text-muted small">轮询真实 Docker 日志；切换容器、参数或关闭面板时，旧请求结果会被丢弃。</p>
      </Drawer>

      <ConfirmDialog spec={confirm} busy={busy} onCancel={() => { setConfirm(null); setConfirmAction(null) }} onConfirm={() => { const a = confirmAction; setConfirm(null); setConfirmAction(null); a?.() }} />
    </div>
  )
}
