import { useEffect, useState } from 'react'
import { api } from '../api'
import { 统计卡, 系统资源, 快捷入口, 系统事件 } from '../data'
import { 图标 } from '../icons'
import { 错误提示, 格式化大小 } from '../components'

export function 仪表盘页() {
  const [实时, 设实时] = useState<{ containers: number; running: number; stopped: number; images: number; memory: number } | null>(null)
  const [错误, 设错误] = useState('')
  useEffect(() => { api.总览().then(设实时).catch(e => 设错误(e.message)) }, [])
  const 值 = (k: keyof NonNullable<typeof 实时>, 兜底: number) => 实时?.[k] ?? 兜底

  const 卡 = 统计卡.map(s => ({ ...s, 值: ({ 容器总数: 值('containers', 13), 运行中: 值('running', 12), 已停止: 值('stopped', 1), 镜像总数: 值('images', 17), 卷总数: 0, 网络总数: 14 } as Record<string, number>)[s.标签] ?? s.值 }))

  return <div className="overview-page" role="main" aria-label="仪表盘概览">
    {错误 && <错误提示 文本={错误} />}
    <section className="stats-section">
      <div className="stats-grid">
        {卡.map((s, i) => <div className={`stat-card stat-${s.色调}`} key={i} draggable>
          <div className="stat-content"><div className="stat-value">{s.值}</div><div className="stat-label">{s.标签}</div></div>
          <div className="stat-icon-wrapper"><图标 名={s.图标} 尺寸={18} className="stat-icon" /></div>
        </div>)}
      </div>
    </section>
    <section className="quick-links-section">
      <h2 className="section-title">快捷入口</h2>
      <div className="quick-links-grid">
        {快捷入口.map(q => <button className="quick-link-card" key={q.标题}>
          <div className="quick-link-icon"><图标 名={q.图标} 尺寸={24} /></div>
          <div className="quick-link-info"><span className="quick-link-title">{q.标题}</span><span className="quick-link-desc">{q.描述}</span></div>
          <图标 名="右箭头" 尺寸={18} />
        </button>)}
      </div>
    </section>
    <div className="bottom-sections">
      <section className="resources-section">
        <h2 className="section-title">系统资源</h2>
        <div className="resources-card">
          {系统资源.map(r => <div className="resource-item" key={r.名称}>
            <div className="resource-header">
              <div className="resource-info"><div className={`resource-icon icon-${r.图标 === 'CPU' ? 'cpu' : r.图标 === '内存' ? 'memory' : 'disk'}`}><图标 名={r.图标} 尺寸={20} /></div><span className="resource-name">{r.名称}</span></div>
              <span className={`resource-percent ${r.百分比 > 70 ? 'warning' : 'success'}`}>{r.百分比}%</span>
            </div>
            <div className="progress-bar"><div className={`progress-fill ${r.百分比 > 70 ? 'warning' : 'success'}`} style={{ width: `${r.百分比}%` }} /></div>
            <div className="resource-meta"><span>已用: {实时 && r.名称 === '内存' ? 格式化大小(实时.memory / 2) : r.已用}</span><span>总量: {r.总量}</span></div>
          </div>)}
        </div>
      </section>
      <section className="events-section">
        <h2 className="section-title">系统事件 <span className="section-subtitle">（最近 30 条）</span></h2>
        <div className="events-card">
          <div className="events-list-scroll"><div className="events-list">
            {系统事件.map((e, i) => <div className="event-item" role="button" tabIndex={0} key={i} title={`点击复制：${e.消息}`}>
              <div className={`event-status status-${e.类型 === '成功' ? 'success' : e.类型 === '信息' ? 'danger' : 'info'}`}><图标 名={e.类型 === '成功' ? '成功' : '信息'} 尺寸={20} /></div>
              <div className="event-content"><span className={`event-type type-${e.类型 === '成功' ? 'success' : e.类型 === '信息' ? 'danger' : 'info'}`}>{e.类型}</span><span className="event-message">{e.消息}</span><span className="event-time">{e.时间}</span></div>
            </div>)}
          </div></div>
          <div className="events-pagination"><button className="page-btn" disabled><图标 名="左箭头" 尺寸={16} /></button><span className="page-info">1 / 6</span><button className="page-btn"><图标 名="右箭头" 尺寸={16} /></button></div>
        </div>
      </section>
    </div>
  </div>
}
