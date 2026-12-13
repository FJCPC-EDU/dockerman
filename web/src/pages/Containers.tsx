import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  api, qs, seg, ApiError, type ContainerDetailResp, type ContainerLogsResp,
  type ContainerOpResp, type ContainerRow, type ContainersResp, type PortRow,
} from '../api'
import { fmtBytes, fmtTime, jsonText, notify, shortImage, shortId, useLoad } from '../lib'
import DataTable, { type Column, type TableFilter } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import CopyText from '../components/CopyText'
import Drawer, { DetailRow, DetailSection } from '../components/Drawer'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import StateBlock, { classifyError } from '../components/StateBlock'
import { containerPortLinks } from './port-links'
import './containers.css'

const STATES = [
  { value: 'running', label: '运行中' }, { value: 'exited', label: '已退出' },
  { value: 'paused', label: '已暂停' }, { value: 'created', label: '已创建' },
  { value: 'restarting', label: '重启中' }, { value: 'dead', label: '异常' },
]

export function containerPortMappings(ports: PortRow[] = []): string[] {
  const mappings = new Set<string>()
  for (const p of ports) {
    if (!Number.isInteger(p.container_port) || p.container_port < 1 || p.container_port > 65535) continue
    const protocol = p.protocol?.toLowerCase() || ''
    const suffix = protocol && protocol !== 'tcp' ? `/${protocol}` : ''
    if (Number.isInteger(p.host_port) && p.host_port > 0 && p.host_port <= 65535) mappings.add(`${p.host_port}:${p.container_port}${suffix}`)
    else if (p.host_port === 0) mappings.add(`${p.container_port}/${protocol || '未知协议'}（未发布）`)
  }
  return [...mappings]
}

export default function Containers() {
  const list = useLoad<ContainersResp>(() => api.get<ContainersResp>('/api/containers?size=1'))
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
    { key: 'protected', label: '保护', options: [{ value: 'yes', label: 'DockerMan 自身' }, { value: 'no', label: '普通容器' }], apply: (c, v) => v === 'yes' ? c.protected : !c.protected },
  ]
  const columns: Array<Column<ContainerRow>> = [
    { key: 'name', title: '名称 / 镜像', render: (c) => <><strong>{c.name}</strong><div className="cell-sub"><CopyText value={c.short_id || c.id} display={shortId(c.short_id || c.id, 12)} mono /></div><div className="cell-sub mono cell-ref"><CopyText value={c.image} display={shortImage(c.image)} mono title={c.image} /></div></>, sortValue: (c) => c.name },
    { key: 'state', title: '状态 / 健康', render: (c) => <div className="cell-stack"><div className="cell-inline"><StatusTag value={c.state} />{c.health && c.health !== 'none' ? <StatusTag value={c.health} /> : null}</div><span className="cell-sub" title={c.status || undefined}>{c.status || '—'}</span></div>, sortValue: (c) => c.state },
    { key: 'project', title: 'Compose', render: (c) => c.project ? <div className="cell-stack">{c.service && c.service !== c.project ? <><Link className="link-btn cell-sub" title={`${c.project} / ${c.service}`} to={`/compose${qs({ project: c.project, service: c.service })}`} onClick={(e) => e.stopPropagation()}>{c.project}</Link><span className="cell-sub text-muted" title={c.service}>{c.service}</span></> : <Link className="link-btn cell-sub" title={c.project} to={`/compose${qs({ project: c.project })}`} onClick={(e) => e.stopPropagation()}>{c.project}</Link>}</div> : <span className="text-muted">—</span> },
    { key: 'ports', title: '端口映射', render: (c) => { const ports = containerPortMappings(c.ports); const links = new Map(containerPortLinks(c.ports).map((link) => [link.label, link.url])); return ports.length ? <div className="container-port-mappings mono">{ports.map((port) => links.has(port) ? <a key={port} className="port-link" href={links.get(port)} target="_blank" rel="noreferrer" title="在新标签页打开">{port}</a> : <span key={port}>{port}</span>)}</div> : <span className="text-muted">—</span> } },
    { key: 'size_rw', title: '可写层', render: (c) => fmtBytes(c.size_rw), sortValue: (c) => c.size_rw ?? null },
    { key: 'created', title: '创建时间', render: (c) => <div className="cell-stack mono"><span className="cell-sub">{fmtTime(c.created).split(' ')[0]}</span><span className="cell-sub text-muted">{fmtTime(c.created).split(' ')[1] ?? ''}</span></div>, sortValue: (c) => c.created },
    { key: 'protected', title: '保护', render: (c) => c.protected ? <span className="tag tag-warning" title="DockerMan 自身容器，受保护">自身</span> : <span className="text-muted">否</span> },
    { key: 'actions', title: '操作', render: (c) => (
      <div className="row-actions container-actions" onClick={(e) => e.stopPropagation()}>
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

  const detailPorts = detail ? containerPortMappings(detail.ports) : []
  const detailPortLinks = new Map(detail ? containerPortLinks(detail.ports).map((link) => [link.label, link.url]) : [])

  return (
    <div className="page-body containers-page">
      <div className="page-head">
        <div><h1>容器</h1><p className="text-muted">{list.loading && !list.data ? '正在读取 Docker…' : list.data?.connected ? 'Docker 已连接' : 'Docker 未连接'}。DockerMan 自身容器受保护；Compose 容器的端口请在所属项目配置中修改。</p></div>
        <button type="button" className="btn btn-secondary btn-sm" disabled={list.loading} onClick={list.reload}>{list.loading ? '刷新中…' : '刷新'}</button>
      </div>
      <section className="card-section">
        <h2>容器列表</h2>
        <DataTable tableKey="containers" columns={columns} rows={list.data?.containers ?? null} rowKey={(c) => c.id} loading={list.loading} error={listError} onRetry={list.reload}
          searchText={(c) => `${c.name} ${c.id} ${c.image} ${c.state} ${c.status} ${c.project} ${c.service}`} searchPlaceholder="搜索名称 / ID / 镜像 / 项目" filters={stateFilters} onRowClick={(c) => setDetailId(c.id)} emptyText="暂无容器" defaultRank={(c) => ['stopped', 'exited', 'created', 'dead'].includes(c.state) ? 1 : 0} />
      </section>

      <Drawer open={detailId !== null} title="容器详情" onClose={() => setDetailId(null)} wide>
        {detailLoading ? <StateBlock kind="loading" /> : detailError ? <StateBlock kind={classifyError(detailError) ?? 'error'} message={detailError.message} onRetry={() => setDetailTick((t) => t + 1)} /> : detail ? <>
          {detail.protected && <div className="callout callout-warn">这是 DockerMan 自身容器，操作已禁用。</div>}
          <DetailSection title="基本信息"><dl>
            <DetailRow label="ID"><Copyable value={detail.detail.id} /></DetailRow>
            <DetailRow label="名称"><Copyable value={detail.detail.name} /></DetailRow>
            <DetailRow label="镜像"><CopyText value={detail.detail.image} display={shortImage(detail.detail.image)} mono title={detail.detail.image} /></DetailRow>
            <DetailRow label="状态"><StatusTag value={detail.detail.state} /> {detail.detail.status}</DetailRow>
            <DetailRow label="健康">{detail.detail.health ? <StatusTag value={detail.detail.health} /> : '—'}</DetailRow>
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
            <DetailSection title="端口">{detailPorts.length ? <div className="container-port-mappings mono">{detailPorts.map((port) => detailPortLinks.has(port) ? <a key={port} className="port-link" href={detailPortLinks.get(port)} target="_blank" rel="noreferrer">{port}</a> : <span key={port}>{port}</span>)}</div> : <span className="text-muted">—</span>}</DetailSection>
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
