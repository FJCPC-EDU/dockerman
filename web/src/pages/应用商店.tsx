import { useState } from 'react'
import { 搜索框, 分段 } from '../ui'
import { 图标 } from '../icons'
import { 商店分类, 商店应用 } from '../data'

export function 应用商店页() {
  const [分类, 设分类] = useState('全部')
  const [搜索, 设搜索] = useState('')
  const 列表 = 商店应用.filter(a =>
    (分类 === '全部' || a.分类 === 分类) && (a.名.includes(搜索) || a.描述.includes(搜索)))

  return <div className="page">
    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索应用名称或描述..." 值={搜索} 变更={设搜索} />
        <button className="sort-btn"><span>最新发布</span><图标 名="下箭头" 尺寸={14} /></button>
        <分段 项={商店分类.slice(0, 8)} 当前={分类} 变更={设分类} />
        <div className="spacer" />
        <span className="chip chip-green"><span className="dot" />商城 CDN</span>
        <span className="chip chip-green"><图标 名="勾选圆" 尺寸={11} />模板已同步</span>
        <button className="icon-btn" title="刷新"><图标 名="刷新" 尺寸={15} /></button>
      </div>
    </div>
    <div className="appstore-grid">
      {列表.map(a => <article className="app-card" key={a.名}>
        <div className="app-top">
          <div className="app-icon"><图标 名="应用商店" 尺寸={21} /></div>
          <div style={{ minWidth: 0 }}>
            <div className="app-name">{a.名}</div>
            <div className="app-ver">latest</div>
          </div>
        </div>
        <div><span className="chip chip-orange">{a.分类}</span></div>
        <p className="app-desc">{a.描述}</p>
        <div className="app-foot"><span /><button className="app-deploy">部署</button></div>
      </article>)}
    </div>
    <div style={{ display: 'flex', justifyContent: 'center' }}>
      <button className="btn">加载更多 ({列表.length} / 63)</button>
    </div>
  </div>
}