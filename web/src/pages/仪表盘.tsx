import { useEffect, useState } from 'react'
import { api } from '../api'
import { 快捷入口, 系统资源, 系统事件 } from '../data'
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

  const 刷新 = () => api.总览().then(设实时).catch(e => 设错误(e.message))
  useEffect(() => { 刷新() }, [])

  const 值 = (k: 'containers' | 'running' | 'stopped' | 'images' | 'volumes' | 'networks', 兜底: number) => 实时?.[k] ?? 兜底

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
          <button className="icon-btn" title="刷新" style={{ marginLeft: 'auto' }} onClick={刷新}>
            <图标 名="刷新" 尺寸={13} />
          </button>
        </div>
        <div className="res-panel">
          {系统资源.map(r => {
            const 百分比 = r.名称 === '内存' && 实时
              ? Math.round((1 - (实时.memory / (31.13 * 1024 ** 3))) * 100)
              : r.百分比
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
                <span>已用: {r.名称 === '内存' && 实时 ? 格式化大小(实时.memory) : r.已用}</span>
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
          {系统事件.map((e, i) => <div className="event" key={i} role="button" tabIndex={0}
            title={`点击复制：${e.消息}`} onClick={() => 复制(e.消息)}
            onKeyDown={ev => { if (ev.key === 'Enter') 复制(e.消息) }}>
            <span className={`event-status ${e.类型 === '成功' ? 'ok' : e.类型 === '信息' ? 'info' : 'bad'}`}>
              <图标 名={e.类型 === '成功' ? '勾选圆' : '信息圆'} 尺寸={18} />
            </span>
            <div className="event-main">
              <span className={`chip ${e.类型 === '成功' ? 'chip-green' : 'chip-red'}`}>{e.类型}</span>
              <span className="event-msg">{e.消息}</span>
              <span className="event-time">{e.时间}</span>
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