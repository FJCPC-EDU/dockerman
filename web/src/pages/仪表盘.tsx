import { useEffect, useState } from 'react'
import { api } from '../api'
import { 快捷入口, 系统资源, 系统事件 } from '../data'
import { 图标 } from '../icons'
import { 统计行 } from '../ui'

function 格式化大小(字节: number): string {
  if (!字节) return '—'
  if (字节 < 1024 ** 3) return `${(字节 / 1024 ** 2).toFixed(1)} MB`
  return `${(字节 / 1024 ** 3).toFixed(2)} GB`
}

export function 仪表盘页() {
  const [实时, 设实时] = useState<{ containers: number; running: number; stopped: number; images: number; volumes: number; networks: number; memory: number } | null>(null)

  useEffect(() => { api.总览().then(设实时).catch(() => {}) }, [])

  const 值 = (k: 'containers' | 'running' | 'stopped' | 'images' | 'volumes' | 'networks', 兜底: number) => 实时?.[k] ?? 兜底

  return <div className="page dash">
    <统计行 列数={6} 图标在右 项={[
      { 图标名: '容器', 值: 值('containers', 13), 标签: '容器总数', 提示: `${值('containers', 13)} 个匹配`, 色调: 'green' },
      { 图标名: '活动', 值: 值('running', 12), 标签: '运行中', 提示: '实时采样', 色调: 'green' },
      { 图标名: '方形', 值: 值('stopped', 1), 标签: '已停止', 提示: '可清理', 色调: 'red' },
      { 图标名: '镜像', 值: 值('images', 17), 标签: '镜像总数', 提示: '本地镜像', 色调: 'gray' },
      { 图标名: '数据卷', 值: 值('volumes', 0), 标签: '卷总数', 提示: '本机存储', 色调: 'blue' },
      { 图标名: '网络', 值: 值('networks', 14), 标签: '网络总数', 提示: '容器挂载', 色调: 'green' },
    ]} />

    <section>
      <div className="section-head"><h2 className="section-title">快捷入口</h2></div>
      <div className="quick-grid">
        {快捷入口.map(q => <button className="quick-card" key={q.标题}>
          <div className="cell-icon tone-green"><图标 名={q.图标} 尺寸={16} /></div>
          <div>
            <span className="quick-title">{q.标题}</span>
            <span className="quick-desc">{q.描述}</span>
          </div>
          <图标 名="右箭头" 尺寸={16} />
        </button>)}
      </div>
    </section>

    <div className="dash-bottom">
      <section>
        <div className="section-head"><h2 className="section-title">系统资源</h2><span className="chip chip-gray">示例</span></div>
        <div className="res-panel">
          {系统资源.map(r => <div className="res-item" key={r.名称}>
            <div className="res-top">
              <div className="res-left">
                <div className={`res-icon tone-${r.名称 === 'CPU' ? 'cyan' : 'green'}`}><图标 名={r.图标} 尺寸={15} /></div>
                <span className="res-name">{r.名称}</span>
              </div>
              <span className={`res-pct ${r.百分比 > 70 ? 'warn' : 'ok'}`}>{r.百分比}%</span>
            </div>
            <div className="bar"><div className={`bar-fill ${r.百分比 > 70 ? 'warn' : ''}`} style={{ width: `${r.百分比}%` }} /></div>
            <div className="res-meta"><span>已用: {r.已用}</span><span>总量: {实时 && r.名称 === '内存' ? 格式化大小(实时.memory) : r.总量}</span></div>
          </div>)}
        </div>
      </section>

      <section>
        <div className="section-head">
          <h2 className="section-title">系统事件</h2>
          <span className="section-sub">（最近 30 条）</span>
          <span className="chip chip-gray">示例</span>
        </div>
        <div className="events-panel">
          {系统事件.map((e, i) => <div className="event" key={i} title={`点击复制：${e.消息}`}>
            <span className={`event-status ${e.类型 === '成功' ? 'ok' : e.类型 === '信息' ? 'info' : 'bad'}`}>
              <图标 名={e.类型 === '成功' ? '勾选圆' : '信息圆'} 尺寸={18} />
            </span>
            <div className="event-main">
              <span className={`chip ${e.类型 === '成功' ? 'chip-green' : 'chip-red'}`}>{e.类型}</span>
              <span className="event-msg">{e.消息}</span>
              <span className="event-time">{e.时间}</span>
            </div>
          </div>)}
          <div className="events-foot">
            <button className="pagebtn" disabled><图标 名="左箭头" 尺寸={13} /></button>
            <span style={{ fontSize: '.75rem', color: 'var(--ink-3)' }}>1 / 6</span>
            <button className="pagebtn"><图标 名="右箭头" 尺寸={13} /></button>
          </div>
        </div>
      </section>
    </div>
  </div>
}