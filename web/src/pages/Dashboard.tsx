import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, qs, type Sample } from '../api'
import { fmtBytes, fmtMemBytes, fmtNum, fmtPercent, fmtTime, useInterval, useLoad } from '../lib'
import { clearDashboardCache, isDashboardSnapshot, readDashboardCache, writeDashboardCache, type DashboardSnapshot } from '../dashboard-cache'
import RegistrySettingsDialog from '../components/RegistrySettingsDialog'
import './enhancements.css'
import StateBlock, { classifyError } from '../components/StateBlock'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'

const REFRESH_MS = 20000
const DISK_REFRESH_MS = 60000

function Sparkline({ samples, field, title, unit }: {
  samples: Sample[]
  field: keyof Pick<Sample, 'running' | 'cpu' | 'mem' | 'net_rx' | 'net_tx' | 'io_r' | 'io_w'>
  title: string; unit: string
}) {
  const pts = samples.filter((s) => Number.isFinite(s.at) && s.at > 0).sort((a, b) => a.at - b.at)
  const vals = pts.map((s) => s[field]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0)
  if (vals.length < 2) return <div className="spark-card"><div className="spark-title">{title}</div><StateBlock kind="empty" message="至少需要 2 个有效真实采样点；未知值不补零" /></div>
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1
  const W = 260, H = 64, P = 4, start = pts[0].at, timeSpan = pts[pts.length - 1].at - start || 1
  const coords = pts.map((s) => {
    const v = s[field]
    if (v === null || !Number.isFinite(v) || v < 0) return null
    return { x: P + ((s.at - start) / timeSpan) * (W - P * 2), y: H - P - ((v - min) / span) * (H - P * 2), at: s.at, value: v }
  })
  const path = coords.map((p, i) => p ? `${i === 0 || coords[i - 1] === null ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}` : '').join(' ')
  const bytes = ['mem', 'net_rx', 'net_tx', 'io_r', 'io_w'].includes(field)
  const format = (v: number | null) => field === 'mem' ? fmtMemBytes(v) : bytes ? fmtBytes(v) : field === 'cpu' ? fmtPercent(v) : fmtNum(v)
  return <div className="spark-card">
    <div className="spark-title">{title}<span className="spark-value">{format(pts[pts.length - 1][field])}</span></div>
    <svg viewBox={`0 0 ${W} ${H}`} className="spark-svg" role="img" aria-label={`${title}真实时间采样，未知值断开连线`}>
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      {coords.map((p, i) => p && <circle key={`${p.at}-${i}`} cx={p.x} cy={p.y} r="1.6" fill="var(--accent)"><title>{fmtTime(p.at)} · {format(p.value)}</title></circle>)}
    </svg><div className="spark-foot"><span>{vals.length} / {pts.length} 有效点</span><span>{unit}</span><span>{fmtTime(start)} → {fmtTime(pts[pts.length - 1].at)}</span></div>
  </div>
}
function cores(v: number | null | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : '未知'
}
function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="stat-card"><div className="stat-label">{label}</div><div className="stat-value">{value}</div>{hint && <div className="stat-hint">{hint}</div>}</div>
}

export function resourceProgress(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(100, value) : null
}
function ResourceMeter({ label, percent, hint }: { label: string; percent: number | null | undefined; hint: string }) {
  const visual = resourceProgress(percent)
  return <div className="stat-card resource-meter"><div className="stat-label">{label}</div><div className="stat-value">{fmtPercent(percent)}</div>{visual === null ? <div className="resource-unknown">百分比未知</div> : <progress max={100} value={visual} aria-label={`${label} ${fmtPercent(percent)}`} title={`真实值 ${fmtPercent(percent)}`} />}<div className="stat-hint">{hint}</div></div>
}

export default function Dashboard({ cacheKey = '' }: { cacheKey?: string }) {
  const [lastGood, setLastGood] = useState<{ key: string; snapshot: DashboardSnapshot | null; browser: boolean }>(() => ({ key: cacheKey, snapshot: readDashboardCache(cacheKey), browser: true }))
  const request = useLoad<{ key: string; snapshot: DashboardSnapshot }>(async () => ({ key: cacheKey, snapshot: await api.get<DashboardSnapshot>('/api/dashboard') }), [cacheKey])
  const { error, loading, reload } = request
  const received = request.data?.key === cacheKey ? request.data.snapshot : null
  const fresh = isDashboardSnapshot(received) ? received : null
  const data = fresh ?? (lastGood.key === cacheKey ? lastGood.snapshot : null)
  const [registryOpen, setRegistryOpen] = useState(false)
  useEffect(() => { setLastGood({ key: cacheKey, snapshot: readDashboardCache(cacheKey), browser: true }) }, [cacheKey])
  useEffect(() => {
    if (error?.status === 401) { clearDashboardCache(cacheKey); setLastGood({ key: cacheKey, snapshot: null, browser: false }); return }
    if (fresh) { setLastGood({ key: cacheKey, snapshot: fresh, browser: false }); writeDashboardCache(cacheKey, fresh) }
  }, [fresh, error, cacheKey])
  useInterval(() => { if (!loading && error?.status !== 401) reload() }, received?.refreshing ? 2000 : REFRESH_MS)
  if (error?.status === 401) return <StateBlock kind="unauthorized" message={error.message} />
  const kind = loading && !data ? 'loading' : classifyError(error)
  if (kind && !data) return <StateBlock kind={kind} message={error?.message} onRetry={reload} />
  if (!data) return <StateBlock kind={received?.refreshing ? 'loading' : 'error'} message={received?.refreshing ? '后台正在生成首份真实快照，稍后自动更新…' : '仪表盘尚无有效快照，请重新读取'} onRetry={reload} />
  const snapshotLabel = !fresh ? lastGood.browser ? '浏览器缓存快照' : '上次成功快照' : fresh.cached ? '后端缓存快照' : '后端新快照'
  const st = data.stats, dk = data.disk
  const dockerCount = (n: number | null) => fmtNum(data.docker.connected ? n : null)
  const samples = data.samples ?? [], ops = data.recent_ops ?? [], events = data.events ?? []
  const recentRuns = data.recent_runs ?? [], failedRuns = data.failed_runs ?? []

  return (
    <div className="page-body dashboard-page">
      <div className="page-head"><div><h1>仪表盘</h1><p className="text-muted">{snapshotLabel} · 生成于 {fmtTime(data.generated_at)}。后台每 {REFRESH_MS / 1000} 秒重新读取；页面先展示有效快照，再通过 API 校验会话与更新真实数据。</p></div><div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={loading} onClick={reload}>{loading ? '读取中…' : '立即刷新'}</button></div></div>
      {(loading || received?.refreshing || !fresh) && <div className="callout callout-info" role="status">{!fresh && lastGood.browser ? '正在校验登录状态并读取最新快照；浏览器缓存仅作快速预览。' : received?.refreshing ? '后端正在刷新，保留上次真实快照，完成后自动更新。' : '正在读取最新快照，已有数据保持可见。'}{received?.cached && Number.isFinite(received.cache_age_seconds) && ` 后端缓存年龄 ${received.cache_age_seconds?.toFixed(1)} 秒。`}</div>}
      {error && <div className="callout callout-danger" role="status">本次刷新失败：{error.message}；以下保留上次成功快照，不作为实时状态。</div>}
      {received?.refresh_error && <div className="callout callout-warn" role="status">后台刷新错误：{received.refresh_error}；以下为上次真实快照。</div>}
      {received && !fresh && !received.refreshing && <div className="callout callout-warn" role="status">最新响应尚无有效快照，以下保留上次数据；请重试刷新。</div>}
      <div className="two-col">
        <section className="card-section"><div className="page-head"><h2>Docker 连接</h2><button type="button" className="btn btn-secondary btn-sm" onClick={() => setRegistryOpen(true)}>镜像源 / 代理设置</button></div><dl className="kv-grid">
          <div><dt>连接状态</dt><dd><StatusTag value={data.docker.connected ? 'running' : 'error'} label={data.docker.connected ? '已连接' : '未连接'} /></dd></div><div><dt>版本</dt><dd><Copyable value={data.docker.version || '—'} /></dd></div><div><dt>API 版本</dt><dd><Copyable value={data.docker.api_version || '—'} /></dd></div><div><dt>主机</dt><dd><Copyable value={data.docker.host || '—'} /></dd></div><div><dt>系统 / 架构</dt><dd>{data.docker.os || '—'} / {data.docker.arch || '—'}</dd></div><div><dt>原错误原因</dt><dd className={data.docker.error ? 'text-danger' : 'text-muted'}>{data.docker.error || '无'}</dd></div>
        </dl></section>
        <section className="card-section"><div className="page-head"><h2>资源概览</h2><div className="row-actions wrap"><Link className="link-btn" to="/containers">容器 →</Link><Link className="link-btn" to="/images">镜像 →</Link><Link className="link-btn" to="/volumes">数据卷 →</Link><Link className="link-btn" to="/compose">Compose →</Link></div></div><div className="stat-grid">
          <StatCard label="容器总数" value={dockerCount(data.containers.total)} /><StatCard label="运行中" value={dockerCount(data.containers.running)} /><StatCard label="已停止" value={dockerCount(data.containers.stopped)} /><StatCard label="已暂停" value={dockerCount(data.containers.paused)} /><StatCard label="异常" value={dockerCount(data.containers.abnormal)} /><StatCard label="镜像" value={dockerCount(data.images)} /><StatCard label="数据卷" value={dockerCount(data.volumes)} /><StatCard label="Compose 项目" value={fmtNum(data.projects)} />
        </div></section>
      </div>
      <div className="two-col">
        <section className="card-section"><h2>运行容器合计资源</h2><p className="callout callout-info">{st.scope || '运行容器合计（非宿主机整体）'}。JSON null 表示未知，不补 0；网络与 IO 显示累计数据量，不是每秒速率。</p>{!st.available ? <StateBlock kind="empty" message="当前无可用统计；数值未知" /> : <div className="stat-grid">
          <ResourceMeter label="CPU（宿主机基准）" percent={st.host_cpu_percent} hint={`已用 ${cores(st.cpu_cores_used)} 核 / 宿主机 ${fmtNum(st.host_cpus)} 核；累计核基准 ${fmtPercent(st.cpu_percent)}`} /><ResourceMeter label="内存（宿主机基准）" percent={st.host_mem_percent} hint={`已用 ${fmtMemBytes(st.mem_bytes)}`} /><StatCard label="网络接收（累计）" value={fmtBytes(st.net_rx)} /><StatCard label="网络发送（累计）" value={fmtBytes(st.net_tx)} /><StatCard label="磁盘读取（累计）" value={fmtBytes(st.io_read)} /><StatCard label="磁盘写入（累计）" value={fmtBytes(st.io_write)} />
        </div>}</section>
        <section className="card-section"><h2>Docker 磁盘占用</h2><p className="callout callout-info">{dk.note || 'Docker 存储占用（非宿主机整个磁盘）'}；后端缓存最长 {DISK_REFRESH_MS / 1000} 秒。</p>{!dk.available ? <StateBlock kind="empty" message="Docker 磁盘占用明细未知" /> : <div className="stat-grid">
          <StatCard label="镜像" value={fmtBytes(dk.images_bytes)} /><StatCard label="容器可写层" value={fmtBytes(dk.containers_bytes)} /><StatCard label="数据卷" value={fmtBytes(dk.volumes_bytes)} /><StatCard label="构建缓存" value={fmtBytes(dk.build_cache_bytes)} /><StatCard label="可回收估算" value={fmtBytes(dk.reclaimable_bytes)} hint="不等于清理实际释放量" />
        </div>}<p className="text-muted small">共享镜像层不简单相加，实际释放量以清理日志为准。</p></section>
      </div>
      <section className="card-section"><h2>短期趋势（真实时间采样）</h2><p className="text-muted small">按实际时间间隔绘制，未知值断开连线；至少 2 个有效点，不补零、不生成模拟值。</p>{!samples.length ? <StateBlock kind="empty" message="暂无采样，运行一段时间后积累真实历史" /> : <div className="spark-grid"><Sparkline samples={samples} field="running" title="运行中容器" unit="个" /><Sparkline samples={samples} field="cpu" title="CPU（累计核基准）" unit="%（100% = 1 核）" /><Sparkline samples={samples} field="mem" title="内存" unit="MB / GB" /><Sparkline samples={samples} field="net_rx" title="网络接收（累计）" unit="MB / GB" /><Sparkline samples={samples} field="net_tx" title="网络发送（累计）" unit="MB / GB" /></div>}</section>
      <div className="two-col">
        <section className="card-section"><h2>最近操作</h2>{!ops.length ? <StateBlock kind="empty" /> : <ul className="timeline-list">{ops.map((o, i) => <li key={`${o.at}-${i}`}><span className="mono text-muted">{fmtTime(o.at)}</span><span>{o.actor} · {o.action} · {o.target}</span><StatusTag value={o.result === 'success' ? 'success' : o.result === 'failure' ? 'failure' : 'muted'} label={o.result || '—'} /></li>)}</ul>}</section>
        <section className="card-section"><h2>Docker 事件</h2>{!events.length ? <StateBlock kind="empty" /> : <ul className="timeline-list">{events.map((e, i) => <li key={`${e.time}-${i}`}><span className="mono text-muted">{fmtTime(e.time)}</span><span>{e.type} / {e.action} · {e.name}</span></li>)}</ul>}</section>
      </div>
      <div className="two-col">
        <section className="card-section"><div className="page-head"><h2>最近执行记录</h2><Link className="link-btn" to="/tasks">全部记录 →</Link></div>{!recentRuns.length ? <StateBlock kind="empty" /> : <ul className="timeline-list">{recentRuns.map((r) => <li key={r.id}><Link className="link-btn" to={`/tasks${qs({ run: r.id })}`}>#{r.id} · {fmtTime(r.started)}</Link><span>{r.kind} · {r.target || '—'}{r.error && <span className="text-danger"> · {r.error}</span>}</span><StatusTag value={r.status} /></li>)}</ul>}</section>
        <section className="card-section"><h2>失败执行</h2>{!failedRuns.length ? <StateBlock kind="empty" message="暂无失败记录" /> : <ul className="timeline-list">{failedRuns.map((r) => <li key={r.id}><Link className="link-btn" to={`/tasks${qs({ run: r.id })}`}>#{r.id} · 日志 →</Link><span>{r.kind} · {r.target || '—'} · <span className="text-danger">{r.error || r.status}</span></span><StatusTag value={r.status} /></li>)}</ul>}</section>
      </div>
      <p className="data-boundary">统计来自 Docker 与后端 SQLite；运行容器合计不是宿主机整体，CPU / 内存百分比以宿主机容量为基准，网络 / IO 仅累计数据量。Docker 存储不是宿主机整盘，趋势只使用真实采样。</p>
      {registryOpen && <RegistrySettingsDialog onClose={() => setRegistryOpen(false)} />}
    </div>
  )
}
