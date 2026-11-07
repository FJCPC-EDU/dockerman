import { useState } from 'react'
import { 搜索框 } from '../ui'
import { 图标 } from '../icons'
import { 导航应用 } from '../data'

export function 导航页() {
  const [搜索, 设搜索] = useState('')
  const [显示隐藏, 设显示隐藏] = useState(false)
  const 列表 = 导航应用.filter(a => a.名.includes(搜索))

  return <div className="page">
    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索应用名称..." 值={搜索} 变更={设搜索} />
        <button className={`btn ${显示隐藏 ? 'btn-soft' : ''}`} onClick={() => 设显示隐藏(!显示隐藏)}>
          <input type="checkbox" checked={显示隐藏} readOnly style={{ margin: 0, accentColor: 'var(--green-500)' }} />显示隐藏
        </button>
        <div className="spacer" />
        <button className="icon-btn" title="刷新"><图标 名="刷新" 尺寸={15} /></button>
        <button className="icon-btn" title="展开"><图标 名="火箭" 尺寸={15} /></button>
        <button className="icon-btn" title="布局"><图标 名="网格" 尺寸={15} /></button>
        <button className="btn btn-primary"><图标 名="加号" 尺寸={15} />添加应用</button>
      </div>
    </div>
    <section className="card group-panel">
      <div className="group-head">
        <图标 名="下箭头" 尺寸={14} />
        <span className="group-title">未分类</span>
        <span className="count-badge">{列表.length}</span>
      </div>
      <div className="nav-page-grid">
        {列表.map(a => <div className="nav-app" key={a.名}>
          <div className="nav-app-icon"><图标 名="容器" 尺寸={24} /></div>
          <div className="nav-app-name">{a.名}</div>
          <span className="chip chip-blue">AUTO</span>
          <button className="nav-app-link"><图标 名="链接" 尺寸={12} />内网</button>
        </div>)}
      </div>
    </section>
  </div>
}