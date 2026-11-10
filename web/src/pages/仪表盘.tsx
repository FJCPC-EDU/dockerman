import { useEffect, useState } from 'react'
import { api } from '../api'
import { 快捷入口 } from '../data'
import { 图标 } from '../icons'
import { 统计行, 提示条 } from '../ui'
import { 镜像维护弹窗 } from '../镜像维护'

function 格式化大小(字节: number): string {
  if (!字节) return '—'
  if (字节 < 1024 ** 3) return `${(字节 / 1024 ** 2).toFixed(1)} MB`
  return `${(字节 / 1024 ** 3).toFixed(2)} GB`
}

const 引导步骤 = [
  { 标题: '先连接 Docker', 说明: '在「设置」里填入 Docker Engine 地址,保存前会自动连接验证。' },
  { 标题: '查看容器和镜像', 说明: '「容器」「镜像」两页可以直接启停、拉取、删除,操作会立即下发到引擎。' },
  { 标题: '用编排管理多容器', 说明: '把项目文件夹放进项目根目录(每个目录一份 compose.yaml),「Compose」页会自动扫描出来。' },
  { 标题: '定时清理', 说明: '「空间清理」页会列出未使用的容器、镜像、网络,勾选后可一键释放空间。' },
]

export function 仪表盘页({ 跳转 }: { 跳转: (p: string) => void }) {
  const [实时, 设实时] = useState<{ containers: number; running: number; stopped: number; images: number; volumes: number; networks: number; memory: number } | null>(null)
  const [提示, 设提示] = useState('')
  const [错误, 设错误] = useState('')
  const [维护打开, 设维护打开] = useState(false)
  const [引导打开, 设引导打开] = useState(false)
  const [引导步, 设引导步] = useState(0)
  const [历史打开, 设历史打开] = useState(false)
  const [历史天数, 设历史天数] = useState<1 | 7 | 30>(1)
  const [历史点, 设历史点] = useState<{ at: string; cpuPct: number; memBytes: number; memLimit: number }[]>([])
  const [历史载入, 设历史载入] = useState(false)
  const [事件列表, 设事件列表] = useState<{ id: number; type: string; message: string; time: string }[]>([])
  const [资源, 设资源] = useState<{
    cpuPct: number; memUsed: number; memLimit: number; memPct: number
    diskUsed: number; diskTotal: number; diskPct: number; cpus: number; note: string
  } | null>(null)

  const 刷新 = () => {
    api.总览().then(设实时).catch(e => 设错误(e.message))
    api.系统事件().then(设事件列表).catch(() => {})
    api.系统资源().then(r => 设资源({
      cpuPct: r.cpuPct, memUsed: r.memUsed, memLimit: r.memLimit, memPct: r.memPct,
      diskUsed: r.diskUsed, diskTotal: r.diskTotal, diskPct: r.diskPct, cpus: r.cpus, note: r.note,
    })).catch(() => {})
  }
  useEffect(() => { 刷新() }, [])

  const 值 = (k: 'containers' | 'running' | 'stopped' | 'images' | 'volumes' | 'networks', 兜底: number) => 实时?.[k] ?? 兜底

  async function 加载历史(days: 1 | 7 | 30) {
    设历史载入(true)
    try { 设历史点((await api.性能历史(days)).points || []) }
    catch { 设历史点([]) }
    finally { 设历史载入(false) }
  }
  useEffect(() => { if (历史打开) void 加载历史(历史天数) }, [历史打开, 历史天数])

  const 历史摘要 = (() => {
    if (!历史点.length) return null
    const 平均 = 历史点.reduce((a, p) => a + p.cpuPct, 0) / 历史点.length
    const 峰值 = Math.max(...历史点.map(p => p.cpuPct))
    const 内存峰 = Math.max(...历史点.map(p => p.memBytes))
    return { 平均, 峰值, 内存峰 }
  })()
  // 生成 SVG 折线(横轴按索引均分,纵轴 0~100*核心数)
  function 折线(取: (p: { cpuPct: number }) => number) {
    if (历史点.length < 2) return ''
    const 最大 = Math.max(100, ...历史点.map(p => p.cpuPct)) * 1.1
    return 历史点.map((p, i) => {
      const x = (i / (历史点.length - 1)) * 720
      const y = 120 - (取(p) / 最大) * 120
      return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)
    }).join(' ')
  }

  async function 复制(文本: string) {
    try {
      await navigator.clipboard.writeText(文本)
      设提示(`已复制:${文本.slice(0, 40)}`)
      setTimeout(() => 设提示(''), 2500)
    } catch {
      设错误('浏览器拒绝了剪贴板访问')
    }
  }

  return <div className="page dash">
    {历史打开 && <div className="modal-mask" onClick={() => 设历史打开(false)}>
      <div className="modal" style={{ width: 'min(880px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="性能历史弹窗">
        <div className="modal-head">
          <h3 className="modal-title">性能历史</h3>
          <button className="icon-btn" onClick={() => 设历史打开(false)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <span className="form-label">时间范围</span>
            <select className="input" style={{ width: 160 }} value={历史天数}
              onChange={e => 设历史天数(Number(e.target.value) as 1 | 7 | 30)}>
              <option value={1}>最近 24 小时</option>
              <option value={7}>最近 7 天</option>
              <option value={30}>最近 30 天</option>
            </select>
            <span className="chip chip-gray">{历史点.length} 个采样点</span>
          </div>
          {历史载入 && <div className="palette-empty">正在读取历史…</div>}
          {!历史载入 && 历史点.length === 0 && <div className="palette-empty">
            暂无可用历史。面板每 2 分钟采样一次,运行一段时间后即可查看曲线。
          </div>}
          {!历史载入 && 历史摘要 && <>
            <div className="history-summary" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: 12 }}>
              <div className="info-card"><div className="info-card-title">CPU 平均</div><strong>{历史摘要.平均.toFixed(1)}%</strong></div>
              <div className="info-card"><div className="info-card-title">CPU 峰值</div><strong>{历史摘要.峰值.toFixed(1)}%</strong></div>
              <div className="info-card"><div className="info-card-title">内存峰值</div><strong>{格式化大小(历史摘要.内存峰)}</strong></div>
            </div>
            <div className="history-chart" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 12 }}>
              <div className="form-label" style={{ marginBottom: 6 }}>CPU 负载</div>
              <svg viewBox="0 0 720 120" preserveAspectRatio="none" style={{ width: '100%', height: 140 }}
                role="img" aria-label="CPU 负载曲线">
                <path d="M0 0H720 M0 60H720 M0 120H720" stroke="var(--line)" strokeWidth="1" fill="none" />
                <path d={折线(p => p.cpuPct)} stroke="var(--green-500)" strokeWidth="2" fill="none" />
              </svg>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '.68rem', color: 'var(--ink-4)' }}>
                <span>{历史点.length ? new Date(历史点[0].at).toLocaleString('zh-CN', { hour12: false }) : '-'}</span>
                <span>{历史点.length ? new Date(历史点[历史点.length - 1].at).toLocaleString('zh-CN', { hour12: false }) : '-'}</span>
              </div>
            </div>
            <p style={{ fontSize: '.7rem', color: 'var(--ink-4)', marginTop: 8 }}>
              面板进程可见的容器资源采样;缺失区间按无数据处理,不按空闲计算。
            </p>
          </>}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => void 加载历史(历史天数)}>刷新</button>
          <button className="btn btn-primary" onClick={() => 设历史打开(false)}>关闭</button>
        </div>
      </div>
    </div>}
    <提示条 错误={错误} 消息={提示} />
    <统计行 列数={6} 图标在右 项={[
      { 图标名: '容器', 值: 值('containers', 0), 标签: '容器总数', 提示: `${值('containers', 0)} 个匹配`, 色调: 'green' },
      { 图标名: '活动', 值: 值('running', 0), 标签: '运行中', 提示: '实时采样', 色调: 'green' },
      { 图标名: '方形', 值: 值('stopped', 0), 标签: '已停止', 提示: '可清理', 色调: 'red' },
      { 图标名: '镜像', 值: 值('images', 0), 标签: '镜像总数', 提示: '本地镜像', 色调: 'gray' },
      { 图标名: '数据卷', 值: 值('volumes', 0), 标签: '卷总数', 提示: '本机存储', 色调: 'blue' },
      { 图标名: '网络', 值: 值('networks', 0), 标签: '网络总数', 提示: '容器挂载', 色调: 'green' },
    ]} />

    <section>
      <div className="section-head"><h2 className="section-title">快捷入口</h2></div>
      <div className="quick-grid">
        <button className="quick-card" onClick={() => 设维护打开(true)}>
          <div className="cell-icon tone-green"><图标 名="下载" 尺寸={16} /></div>
          <div>
            <span className="quick-title">{快捷入口[0].标题}</span>
            <span className="quick-desc">{快捷入口[0].描述}</span>
          </div>
          <图标 名="右箭头" 尺寸={16} />
        </button>
        <button className="quick-card" onClick={() => { 设引导步(0); 设引导打开(true) }}>
          <div className="cell-icon tone-green"><图标 名="火箭" 尺寸={16} /></div>
          <div>
            <span className="quick-title">{快捷入口[1].标题}</span>
            <span className="quick-desc">{快捷入口[1].描述}</span>
          </div>
          <图标 名="右箭头" 尺寸={16} />
        </button>
      </div>
    </section>

    <div className="dash-bottom">
      <section>
        <div className="section-head">
          <h2 className="section-title">系统资源</h2>
          <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => 设历史打开(true)}>
            <图标 名="时钟" 尺寸={13} />性能历史
          </button>
          <button className="icon-btn" title="刷新" onClick={刷新}>
            <图标 名="刷新" 尺寸={13} />
          </button>
        </div>
        <div className="res-panel">
          {([
            { 名称: 'CPU', 图标: 'CPU', 百分比: 资源?.cpuPct ?? 0, 已用: 资源 ? 资源.cpuPct.toFixed(1) + '%' : '—', 总量: 资源?.cpus ? 资源.cpus + ' 核' : '多核' },
            { 名称: '内存', 图标: '内存', 百分比: 资源?.memPct ?? 0, 已用: 资源 ? 格式化大小(资源.memUsed) : '—', 总量: 资源 ? 格式化大小(资源.memLimit) : '—' },
            { 名称: '磁盘', 图标: '磁盘', 百分比: 资源?.diskPct ?? 0, 已用: 资源 ? 格式化大小(资源.diskUsed) : '—', 总量: 资源 ? 格式化大小(资源.diskTotal) : '—' },
          ] as { 名称: string; 图标: string; 百分比: number; 已用: string; 总量: string }[]).map(r => {
            const 百分比 = Math.round(r.百分比)
            return <div className="res-item" key={r.名称}>
              <div className="res-top">
                <div className="res-left">
                  <div className={`res-icon tone-${r.名称 === 'CPU' ? 'cyan' : 'green'}`}><图标 名={r.图标} 尺寸={15} /></div>
                  <span className="res-name">{r.名称}</span>
                </div>
                <span className={`res-pct ${百分比 > 70 ? 'warn' : 'ok'}`}>{百分比}%</span>
              </div>
              <div className="bar"><div className={`bar-fill ${百分比 > 70 ? 'warn' : ''}`} style={{ width: `${Math.min(100, 百分比)}%` }} /></div>
              <div className="res-meta">
                <span>已用: {r.已用}</span>
                <span>总量: {r.总量}</span>
              </div>
            </div>
          })}
        </div>
      </section>

      <section>
        <div className="section-head">
          <h2 className="section-title">系统事件</h2>
          <span className="section-sub">（点击复制）</span>
        </div>
        <div className="events-panel">
          {事件列表.length === 0 && <div className="palette-empty" style={{ padding: 30 }}>
            暂无系统事件。镜像检测、定时任务执行后会自动记录到这里。
          </div>}
          {事件列表.map(e => <div className="event" key={e.id} role="button" tabIndex={0}
            title={`点击复制：${e.message}`} onClick={() => 复制(e.message)}
            onKeyDown={ev => { if (ev.key === 'Enter') 复制(e.message) }}>
            <span className={`event-status ${e.type === 'success' ? 'ok' : e.type === 'info' ? 'info' : 'bad'}`}>
              <图标 名={e.type === 'success' ? '勾选圆' : '信息圆'} 尺寸={18} />
            </span>
            <div className="event-main">
              <span className={`chip ${e.type === 'success' ? 'chip-green' : e.type === 'error' ? 'chip-red' : 'chip-blue'}`}>
                {e.type === 'success' ? '成功' : e.type === 'error' ? '错误' : e.type === 'warning' ? '警告' : '信息'}
              </span>
              <span className="event-msg">{e.message}</span>
              <span className="event-time">{e.time}</span>
            </div>
          </div>)}
        </div>
      </section>
    </div>

    <镜像维护弹窗 打开={维护打开} 关闭={() => 设维护打开(false)} on提示={设提示} />

    {引导打开 && <div className="modal-mask" onClick={() => 设引导打开(false)}>
      <div className="modal" style={{ width: 'min(480px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="新手引导">
        <div className="modal-head">
          <h3 className="modal-title">新手引导 · {引导步 + 1}/{引导步骤.length}</h3>
          <button className="icon-btn" onClick={() => 设引导打开(false)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <div style={{ fontSize: '.95rem', fontWeight: 700, marginBottom: 6 }}>{引导步骤[引导步].标题}</div>
          <p style={{ margin: 0, color: 'var(--ink-2)', lineHeight: 1.8, fontSize: '.84rem' }}>{引导步骤[引导步].说明}</p>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => 设引导打开(false)}>以后再说</button>
          {引导步 > 0 && <button className="btn" onClick={() => 设引导步(引导步 - 1)}>上一步</button>}
          {引导步 < 引导步骤.length - 1
            ? <button className="btn btn-primary" onClick={() => 设引导步(引导步 + 1)}>下一步</button>
            : <button className="btn btn-primary" onClick={() => { 设引导打开(false); 跳转('/settings') }}>去设置引擎</button>}
        </div>
      </div>
    </div>}
  </div>
}