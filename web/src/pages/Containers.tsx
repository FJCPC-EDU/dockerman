import { useEffect, useRef, useState } from 'react'
import {
  api, qs, seg, ApiError, type ContainerDetailResp, type ContainerLogsResp,
  type ContainerOpResp, type ContainerRow, type ContainerStatsResp, type ContainersResp,
} from '../api'
import { fmtBytes, fmtTime, jsonText, notify, useInterval, useLoad } from '../lib'
import DataTable, { type Column, type TableFilter } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import Drawer, { DetailRow, DetailSection } from '../components/Drawer'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import StateBlock, { classifyError } from '../components/StateBlock'

const STATES = [
  { value: 'running', label: '运行中' }, { value: 'exited', label: '已退出' },
  { value: 'paused', label: '已暂停' }, { value: 'created', label: '已创建' },
  { value: 'restarting', label: '重启中' }, { value: 'dead', label: '异常' },
]

export default function Containers() {
  const list = useLoad<ContainersResp>(() => api.get<ContainersResp>('/api/containers'))
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ContainerDetailResp | null>(null)
  const [detailError, setDetailError] = useState<ApiError | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const [logId, setLogId] = useState<string | null>(null)
  const [logLines, setLogLines] = useState<string[]>([])
  const [logError, setLogError] = useState<ApiError | null>(null)
  const [logLoading, setLogLoading] = useState(false)
  const [tail, setTail] = useState(200)
  const [timestamps, setTimestamps] = useState(true)
  const [pauseScroll, setPauseScroll] = useState(false)
  const [follow, setFollow] = useState(false)
  const logRef = useRef<HTMLPreElement>(null)

  const [statsId, setStatsId] = useState<string | null>(null)
  const [stats, setStats] = useState<ContainerStatsResp | null>(null)
  const [statsError, setStatsError] = useState<ApiError | null>(null)

  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [confirmAction, setConfirmAction] = useState<(() => void) | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (detailId === null) { setDetail(null); setDetailError(null); return }
    let alive = true
    setDetailLoading(true)
    api.get<ContainerDetailResp>(`/api/containers/${seg(detailId)}`)
      .then((d) => { if (alive) { setDetail(d); setDetailError(null); setDetailLoading(false) } })
      .catch((e: unknown) => {
        if (alive) { setDetailError(e instanceof ApiError ? e : new ApiError(0, String(e))); setDetailLoading(false) }
      })
    return () => { alive = false }
  }, [detailId])

  async function loadLogs(id: string, t: number, ts: boolean) {
    try {
      const r = await api.get<ContainerLogsResp>(`/api/containers/${seg(id)}/logs${qs({ tail: t, timestamps: ts ? 1 : 0 })}`)
      setLogLines(r.lines ?? [])
      setLogError(null)
    } catch (e) {
      setLogError(e instanceof ApiError ? e : new ApiError(0, String(e)))
    } finally { setLogLoading(false) }
  }

  function openLogs(c: ContainerRow) {
    setLogId(c.id)
    setLogLines([])
    setLogError(null)
    setLogLoading(true)
    setFollow(true)
    void loadLogs(c.id, tail, timestamps)
  }

  // 轮询实现实时日志（二选一中的轮询方案，避免 SSE 断连状态难管理）
  useInterval(() => {
    if (logId && follow) void loadLogs(logId, tail, timestamps)
  }, follow && logId !== null ? 2000 : null)

  useEffect(() => {
    if (!pauseScroll && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [logLines, pauseScroll])

  useInterval(() => {
    if (!statsId) return
    void api.get<ContainerStatsResp>(`/api/containers/${seg(statsId)}/stats`)
      .then((s) => { setStats(s); setStatsError(null) })
      .catch((e: unknown) => setStatsError(e instanceof ApiError ? e : new ApiError(0, String(e))))
  }, statsId !== null ? 3000 : null)

  async function op(c: ContainerRow, operation: string, force = false) {
    setBusy(true)
    try {
      const r = await api.post<ContainerOpResp>(`/api/containers/${seg(c.id)}/op`, { op: operation, force })
      if (r.ok) {
        notify(`容器 ${c.name}：${operation} 已执行`, 'success')
        list.reload()
        if (detailId === c.id) setDetailId(null)
        if (logId === c.id) void loadLogs(c.id, tail, timestamps)
      } else {
        notify(r.error || '操作失败', 'error')
      }
    } catch (e) { notify(e instanceof Error ? e.message : '操作失败', 'error') }
    finally { setBusy(false) }
  }

  function askRemove(c: ContainerRow) {
    const running = c.state === 'running'
    setConfirm({
      title: running ? '强制删除运行中的容器' : '删除容器',
      objects: [`${c.name}（ID ${c.short_id || c.id}，镜像 ${c.image}，当前状态 ${c.status || c.state}）`],
      impact: running
        ? '容器正在运行，将使用 force=true 强制停止并移除容器；容器可写层数据将丢失。'
        : '移除该容器定义与可写层；不会删除镜像，不会删除数据卷（volume）中的数据。',
      deletesData: true,
      confirmLabel: running ? '强制删除' : '删除容器',
      extra: c.protected ? '该容器为 dockerman 自身，危险操作已禁用。' : undefined,
    })
    setConfirmAction(() => () => void op(c, 'remove', running))
  }

  const stateFilters: Array<TableFilter<ContainerRow>> = [
    {
      key: 'state', label: '状态', options: STATES,
      apply: (c, v) => c.state === v,
    },
    {
      key: 'protected', label: '保护', options: [{ value: 'yes', label: 'dockerman 自身' }, { value: 'no', label: '普通容器' }],
      apply: (c, v) => v === 'yes' ? c.protected : !c.protected,
    },
  ]

  const columns: Array<Column<ContainerRow>> = [
    { key: 'name', title: '名称', render: (c) => <><strong>{c.name}</strong><div className="cell-sub"><Copyable value={c.short_id || c.id} truncate={12} /></div></>, sortValue: (c) => c.name },
    { key: 'image', title: '镜像', render: (c) => <Copyable value={c.image} truncate={30} /> },
    { key: 'state', title: '状态', render: (c) => <div className="cell-stack"><StatusTag value={c.state} /><span className="text-muted small">{c.status || '—'}</span></div>, sortValue: (c) => c.state },
    { key: 'health', title: '健康', render: (c) => c.health ? <StatusTag value={c.health} label={c.health} /> : <span className="text-muted">—</span> },
    { key: 'project', title: 'Compose', render: (c) => c.project ? <span>{c.project}{c.service ? ` / ${c.service}` : ''}</span> : <span className="text-muted">—</span> },
    { key: 'ports', title: '端口', render: (c) => c.ports?.length ? <span>{c.ports.length} 条映射</span> : <span className="text-muted">—</span> },
    { key: 'created', title: '创建时间', render: (c) => fmtTime(c.created), sortValue: (c) => c.created },
    { key: 'protected', title: '保护', render: (c) => c.protected ? <span className="tag tag-warning">dockerman 自身</span> : <span className="text-muted">否</span> },
    {
      key: 'actions', title: '操作',
      render: (c) => (
        <div className="row-actions wrap" onClick={(e) => e.stopPropagation()}>
          {c.protected ? (
            <span className="text-muted small">受保护：危险操作已禁用</span>
          ) : (
            <>
              <button type="button" className="btn btn-secondary btn-xs" disabled={busy || c.state === 'running'} onClick={() => void op(c, 'start')}>启动</button>
              <button type="button" className="btn btn-secondary btn-xs" disabled={busy || c.state !== 'running'} onClick={() => void op(c, 'stop')}>停止</button>
              <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => void op(c, 'restart')}>重启</button>
              <button type="button" className="btn btn-danger btn-xs" disabled={busy} onClick={() => askRemove(c)}>删除</button>
            </>
          )}
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => setDetailId(c.id)}>详情</button>
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => openLogs(c)}>日志</button>
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => { setStatsId(c.id); setStats(null) }}>实时 stats</button>
        </div>
      ),
    },
  ]

  return (
    <div className="page-body">
      <div className="page-head">
        <div>
          <h1>容器</h1>
          <p className="text-muted">
            {list.data?.connected ? 'Docker 已连接' : <span className="text-danger">Docker 未连接：{list.data?.error || '—'}</span>}。
            受保护容器（dockerman 自身）禁用启动/停止/重启/删除等危险操作。
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={list.reload}>刷新</button>
      </div>

      <section className="card-section">
        <DataTable
          columns={columns}
          rows={list.data?.containers ?? null}
          rowKey={(c) => c.id}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          searchText={(c) => `${c.name} ${c.id} ${c.image} ${c.state} ${c.status} ${c.project} ${c.service}`}
          searchPlaceholder="搜索名称 / ID / 镜像 / 项目"
          filters={stateFilters}
          onRowClick={(c) => setDetailId(c.id)}
          emptyText={list.data && !list.data.connected ? 'Docker 未连接' : '暂无容器'}
        />
      </section>

      <Drawer open={detailId !== null} title="容器详情" onClose={() => setDetailId(null)} wide>
        {detailLoading && !detail ? <StateBlock kind="loading" /> : detailError && !detail ? (
          <StateBlock kind={classifyError(detailError) ?? 'error'} message={detailError.message} />
        ) : detail ? (
          <>
            {detail.protected && <div className="callout callout-warn">这是 dockerman 自身容器（protected），危险操作已禁用，避免管理面板把自己停掉。</div>}
            <DetailSection title="基本信息">
              <dl>
                <DetailRow label="ID"><Copyable value={detail.detail.id} /></DetailRow>
                <DetailRow label="名称"><Copyable value={detail.detail.name} /></DetailRow>
                <DetailRow label="镜像">{detail.detail.image}</DetailRow>
                <DetailRow label="状态"><StatusTag value={detail.detail.state} /> {detail.detail.status}</DetailRow>
                <DetailRow label="健康">{detail.detail.health || '—'}</DetailRow>
                <DetailRow label="创建时间">{fmtTime(detail.detail.created)}</DetailRow>
                <DetailRow label="启动命令"><Copyable value={detail.detail.command || '—'} truncate={40} /></DetailRow>
                <DetailRow label="Compose 归属">{detail.compose_project ? <span>属于项目 <strong>{detail.compose_project}</strong>，端口修改请编辑 Compose 后重新部署</span> : <span className="text-muted">非 Compose 管理</span>}</DetailRow>
              </dl>
            </DetailSection>
            <DetailSection title="环境变量（已脱敏）">
              {detail.env?.length ? (
                <div className="kv-list">
                  {detail.env.map((e, i) => <div key={`${e.key}-${i}`}><code className="mono">{e.key}</code><span className="mono">{e.value_masked}</span></div>)}
                </div>
              ) : <StateBlock kind="empty" message="无环境变量" />}
              <p className="text-muted small">后端返回的值已脱敏，前端不展示明文。</p>
            </DetailSection>
            <DetailSection title="标签">
              {Object.keys(detail.labels ?? {}).length ? (
                <div className="kv-list">
                  {Object.entries(detail.labels).map(([k, v]) => <div key={k}><code className="mono">{k}</code><span>{v}</span></div>)}
                </div>
              ) : <StateBlock kind="empty" message="无标签" />}
            </DetailSection>
            <DetailSection title="挂载">
              <pre className="log-body static-log">{jsonText(detail.mounts)}</pre>
            </DetailSection>
            <DetailSection title="网络">
              <pre className="log-body static-log">{jsonText(detail.networks)}</pre>
            </DetailSection>
            <DetailSection title="端口">
              <pre className="log-body static-log">{jsonText(detail.ports)}</pre>
            </DetailSection>
            <DetailSection title="重启策略">
              <pre className="log-body static-log">{jsonText(detail.restart_policy)}</pre>
            </DetailSection>
          </>
        ) : <StateBlock kind="empty" />}
      </Drawer>

      <Drawer open={logId !== null} title="容器日志" onClose={() => { setLogId(null); setFollow(false) }} wide>
        <div className="log-controls">
          <label className="inline-field">尾部行数
            <input type="number" className="input input-xs" min={10} max={5000} value={tail} onChange={(e) => setTail(Math.max(10, Number(e.target.value) || 10))} />
          </label>
          <label className="check-row"><input type="checkbox" checked={timestamps} onChange={(e) => setTimestamps(e.target.checked)} /><span>显示时间戳</span></label>
          <label className="check-row"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /><span>实时跟随（2s 轮询 /logs）</span></label>
          <label className="check-row"><input type="checkbox" checked={pauseScroll} onChange={(e) => setPauseScroll(e.target.checked)} /><span>暂停滚动</span></label>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => logId && void loadLogs(logId, tail, timestamps)}>立即刷新</button>
        </div>
        {logLoading && logLines.length === 0 ? <StateBlock kind="loading" /> : logError && logLines.length === 0 ? (
          <StateBlock kind={classifyError(logError) ?? 'error'} message={logError.message} />
        ) : (
          <pre className="log-body" ref={logRef}>{logLines.length ? logLines.join('\n') : '（无日志内容）'}</pre>
        )}
        <p className="text-muted small">采用轮询 /api/containers/{'{id}'}/logs 实现实时；日志文本以文本节点渲染，敏感值由后端脱敏。</p>
      </Drawer>

      <Drawer open={statsId !== null} title="实时资源统计" onClose={() => { setStatsId(null); setStats(null); setStatsError(null) }}>
        <p className="text-muted small">每 3 秒读取一次 /api/containers/{'{id}'}/stats，仅该容器，不代表宿主机整体。</p>
        {!stats && !statsError ? <StateBlock kind="loading" /> : statsError ? (
          <StateBlock kind={classifyError(statsError) ?? 'error'} message={statsError.message} />
        ) : stats && !stats.available ? (
          <StateBlock kind="empty" message="统计不可用（容器可能未运行）" />
        ) : stats ? (
          <dl className="stat-detail">
            <DetailRow label="CPU">{Number(stats.cpu_percent).toFixed(2)}%</DetailRow>
            <DetailRow label="内存">{fmtBytes(stats.mem_bytes)} / {fmtBytes(stats.mem_limit)}</DetailRow>
            <DetailRow label="内存占比">{stats.mem_limit > 0 ? `${((stats.mem_bytes / stats.mem_limit) * 100).toFixed(1)}%` : '未知'}</DetailRow>
            <DetailRow label="网络接收">{fmtBytes(stats.net_rx)}</DetailRow>
            <DetailRow label="网络发送">{fmtBytes(stats.net_tx)}</DetailRow>
            <DetailRow label="磁盘读取">{fmtBytes(stats.io_read)}</DetailRow>
            <DetailRow label="磁盘写入">{fmtBytes(stats.io_write)}</DetailRow>
          </dl>
        ) : null}
      </Drawer>

      <ConfirmDialog
        spec={confirm}
        busy={busy}
        onCancel={() => { setConfirm(null); setConfirmAction(null) }}
        onConfirm={() => {
          const a = confirmAction
          setConfirm(null); setConfirmAction(null)
          a?.()
        }}
      />
    </div>
  )
}
