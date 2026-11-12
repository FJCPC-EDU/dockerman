import { useEffect, useRef, useState } from 'react'
import { api, ApiError, type DashboardData, type DiskInfo, type Sample } from '../api'
import { fmtBytes, fmtNum, fmtTime, useInterval } from '../lib'
import StateBlock, { classifyError } from '../components/StateBlock'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'

const REFRESH_MS = 20000
const DISK_REFRESH_MS = 60000

function Sparkline({ samples, field, title, unit }: {
  samples: Sample[]
  field: keyof Pick<Sample, 'running' | 'cpu' | 'mem' | 'net_rx' | 'net_tx' | 'io_r' | 'io_w'>
  title: string
  unit: string
}) {
  const pts = samples.filter((s) => typeof s[field] === 'number' && Number.isFinite(s[field] as number))
  if (pts.length < 2) {
    return (
      <div className="spark-card">
        <div className="spark-title">{title}</div>
        <StateBlock kind="empty" message="采样点不足（至少需要 2 个真实采样），暂不绘制趋势" />
      </div>
    )
  }
  const vals = pts.map((s) => s[field] as number)
  const min = Math.min(...vals), max = Math.max(...vals)
  const span = max - min || 1
  const W = 260, H = 64, P = 4
  const coords = vals.map((v, i) => {
    const x = P + (i / (vals.length - 1)) * (W - P * 2)
    const y = H - P - ((v - min) / span) * (H - P * 2)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const last = vals[vals.length - 1]
  const label = field === 'mem' || field === 'net_rx' || field === 'net_tx' || field === 'io_r' || field === 'io_w'
    ? fmtBytes(last) : field === 'cpu' ? `${last.toFixed(1)}%` : fmtNum(last)
  return (
    <div className="spark-card">
      <div className="spark-title">{title} <span className="spark-value">{label}</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} className="spark-svg" role="img" aria-label={`${title}真实采样趋势`}>
        <polyline
          points={coords.join(' ')}
          fill="none"
          stroke="var(--accent, #2f6feb)"
          strokeWidth="1.8"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {coords.map((c, i) => {
          const [x, y] = c.split(',')
          return <circle key={i} cx={x} cy={y} r="1.6" fill="var(--accent, #2f6feb)" />
        })}
      </svg>
      <div className="spark-foot">
        <span>{pts.length} 个真实采样</span>
        <span>{unit}</span>
        <span>{fmtTime(pts[0].at)} → {fmtTime(pts[pts.length - 1].at)}</span>
      </div>
    </div>
  )
}

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat-card">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  )
}

export default function Dashboard() {
  const [data, setData] = useState<DashboardData | null>(null)
  const [disk, setDisk] = useState<DiskInfo | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [loading, setLoading] = useState(true)
  const lastDiskAt = useRef(0)
  const [diskTick, setDiskTick] = useState(0)

  useEffect(() => {
    let alive = true
    const run = async () => {
      try {
        const d = await api.get<DashboardData>('/api/dashboard')
        if (!alive) return
        setData(d)
        setError(null)
        setLoading(false)
        const now = Date.now()
        if (now - lastDiskAt.current >= DISK_REFRESH_MS) {
          lastDiskAt.current = now
          setDisk(d.disk)
        }
      } catch (e) {
        if (!alive) return
        setError(e instanceof ApiError ? e : new ApiError(0, String(e)))
        setLoading(false)
      }
    }
    void run()
    return () => { alive = false }
  }, [diskTick])

  useInterval(() => setDiskTick((t) => t + 1), REFRESH_MS)
  // disk 单独低频强制刷新：普通轮询里按 60s 节流更新，这里保证到点触发一次
  useInterval(() => { lastDiskAt.current = 0; setDiskTick((t) => t + 1) }, DISK_REFRESH_MS)

  const kind = loading && !data ? 'loading' : classifyError(error)
  if (kind && !data) return <StateBlock kind={kind} message={error?.message} onRetry={() => setDiskTick((t) => t + 1)} />
  if (!data) return <StateBlock kind="empty" />

  const st = data.stats
  const dk = disk ?? data.disk
  return (
    <div className="page-body">
      <div className="page-head">
        <div>
          <h1>仪表盘</h1>
          <p className="text-muted">数据来自后端真实 Docker/SQLite 采样，生成于 {fmtTime(data.generated_at)}；普通数据每 {REFRESH_MS / 1000}s 刷新，磁盘占用每 {DISK_REFRESH_MS / 1000}s 刷新。</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDiskTick((t) => t + 1)}>立即刷新</button>
      </div>

      <section className="card-section">
        <h2>Docker 连接</h2>
        <div className="kv-grid">
          <div><span>连接状态</span><StatusTag value={data.docker.connected ? 'running' : 'error'} label={data.docker.connected ? '已连接' : '未连接'} /></div>
          <div><span>版本</span><Copyable value={data.docker.version || '—'} /></div>
          <div><span>API 版本</span><Copyable value={data.docker.api_version || '—'} /></div>
          <div><span>主机</span><Copyable value={data.docker.host || '—'} /></div>
          <div><span>系统 / 架构</span><span>{data.docker.os || '—'} / {data.docker.arch || '—'}</span></div>
          <div><span>错误</span><span className={data.docker.error ? 'text-danger' : 'text-muted'}>{data.docker.error || '无'}</span></div>
        </div>
      </section>

      <section className="card-section">
        <h2>资源概览</h2>
        <div className="stat-grid">
          <StatCard label="容器总数" value={fmtNum(data.containers.total)} />
          <StatCard label="运行中" value={fmtNum(data.containers.running)} />
          <StatCard label="已停止" value={fmtNum(data.containers.stopped)} />
          <StatCard label="已暂停" value={fmtNum(data.containers.paused)} />
          <StatCard label="异常" value={fmtNum(data.containers.abnormal)} />
          <StatCard label="镜像" value={fmtNum(data.images)} />
          <StatCard label="数据卷" value={fmtNum(data.volumes)} />
          <StatCard label="Compose 项目" value={fmtNum(data.projects)} />
        </div>
      </section>

      <section className="card-section">
        <h2>运行容器合计资源</h2>
        <p className="callout callout-info">{st.scope || '运行容器合计（非宿主机整体使用率）'}；以下数值仅对运行中容器求和，不代表宿主机整体 CPU/内存。</p>
        {!st.available ? (
          <StateBlock kind="empty" message="当前无可用统计（可能没有运行中的容器或 Docker 未连接）" />
        ) : (
          <div className="stat-grid">
            <StatCard label="CPU" value={st.cpu_percent === null ? '未知' : `${st.cpu_percent.toFixed(1)}%`} />
            <StatCard label="内存占用" value={fmtBytes(st.mem_bytes)} hint={st.mem_limit ? `上限 ${fmtBytes(st.mem_limit)}` : undefined} />
            <StatCard label="网络接收" value={fmtBytes(st.net_rx)} />
            <StatCard label="网络发送" value={fmtBytes(st.net_tx)} />
            <StatCard label="磁盘读取" value={fmtBytes(st.io_read)} />
            <StatCard label="磁盘写入" value={fmtBytes(st.io_write)} />
          </div>
        )}
      </section>

      <section className="card-section">
        <h2>Docker 磁盘占用</h2>
        <p className="callout callout-info">{dk.note || 'Docker 存储占用（非宿主机整个磁盘）'}；该数据计算成本较高，按 {DISK_REFRESH_MS / 1000}s 低频刷新。</p>
        {!dk.available ? (
          <StateBlock kind="empty" message="Docker 未提供磁盘占用明细（df 不可用）" />
        ) : (
          <div className="stat-grid">
            <StatCard label="镜像" value={fmtBytes(dk.images_bytes)} />
            <StatCard label="容器可写层" value={fmtBytes(dk.containers_bytes)} />
            <StatCard label="数据卷" value={fmtBytes(dk.volumes_bytes)} />
            <StatCard label="构建缓存" value={fmtBytes(dk.build_cache_bytes)} />
            <StatCard label="可回收估算" value={fmtBytes(dk.reclaimable_bytes)} hint="由 Docker 报告，不等于执行清理后实际释放量" />
          </div>
        )}
        <p className="text-muted small">共享镜像层不可简单相加，实际释放量以清理执行结果为准。</p>
      </section>

      <section className="card-section">
        <h2>短期趋势（真实采样）</h2>
        <p className="text-muted small">仅使用后端记录的历史采样点绘制；样本不足时显示空状态，不生成任何模拟数据。</p>
        {data.samples.length === 0 ? (
          <StateBlock kind="empty" message="暂无历史采样，运行一段时间后自动积累真实数据" />
        ) : (
          <div className="spark-grid">
            <Sparkline samples={data.samples} field="running" title="运行中容器" unit="个" />
            <Sparkline samples={data.samples} field="cpu" title="CPU" unit="%" />
            <Sparkline samples={data.samples} field="mem" title="内存" unit="字节" />
            <Sparkline samples={data.samples} field="net_rx" title="网络接收" unit="字节" />
            <Sparkline samples={data.samples} field="net_tx" title="网络发送" unit="字节" />
          </div>
        )}
      </section>

      <div className="two-col">
        <section className="card-section">
          <h2>最近操作</h2>
          {data.recent_ops.length === 0 ? <StateBlock kind="empty" /> : (
            <ul className="timeline-list">
              {data.recent_ops.map((o, i) => (
                <li key={`${o.at}-${i}`}>
                  <span className="mono text-muted">{fmtTime(o.at)}</span>
                  <span>{o.actor} · {o.action} · {o.target}</span>
                  <StatusTag value={o.result === 'success' ? 'success' : o.result === 'failure' ? 'failure' : 'muted'} label={o.result || '—'} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card-section">
          <h2>Docker 事件</h2>
          {data.events.length === 0 ? <StateBlock kind="empty" /> : (
            <ul className="timeline-list">
              {data.events.map((e, i) => (
                <li key={`${e.time}-${i}`}>
                  <span className="mono text-muted">{fmtTime(e.time)}</span>
                  <span>{e.type} / {e.action} · {e.name}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="two-col">
        <section className="card-section">
          <h2>最近执行记录</h2>
          {data.recent_runs.length === 0 ? <StateBlock kind="empty" /> : (
            <ul className="timeline-list">
              {data.recent_runs.map((r) => (
                <li key={r.id}>
                  <span className="mono text-muted">#{r.id} {fmtTime(r.started)}</span>
                  <span>{r.kind} · {r.target || '—'}</span>
                  <StatusTag value={r.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card-section">
          <h2>失败任务</h2>
          {data.failed_runs.length === 0 ? <StateBlock kind="empty" message="暂无失败记录" /> : (
            <ul className="timeline-list">
              {data.failed_runs.map((r) => (
                <li key={r.id}>
                  <span className="mono text-muted">#{r.id} {fmtTime(r.started)}</span>
                  <span>{r.kind} · {r.target || '—'} · {r.error || '失败'}</span>
                  <StatusTag value={r.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <p className="data-boundary">
        数据边界：以上统计均为 Docker 守护进程报告或后端 SQLite 记录的真实数据；运行容器资源为合计值而非宿主机整体；磁盘占用为 Docker 存储而非宿主磁盘；趋势仅使用真实采样，无模拟值。
      </p>
    </div>
  )
}
