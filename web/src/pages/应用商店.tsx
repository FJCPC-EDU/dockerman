import { useState } from 'react'
import { 商店分类, 商店应用 } from '../data'
import { 图标 } from '../icons'

export function 应用商店页() {
  const [分类, 设分类] = useState(商店分类[0])
  const [搜索, 设搜索] = useState('')
  const 列表 = 商店应用.filter(a => (分类.startsWith('全部') || a.分类 === 分类.split(' ')[0]) && (a.名.includes(搜索) || a.描述.includes(搜索)))
  return <div className="appstore-page">
    <div className="appstore-head"><span className="appstore-kicker">最新发布</span></div>
    <div className="appstore-toolbar">
      <div className="search-box"><图标 名="搜索" 尺寸={16} /><input placeholder="搜索应用名称或描述..." value={搜索} onChange={e => 设搜索(e.target.value)} /></div>
      <div className="appstore-status"><span className="status-dot is-success" />商城 CDN 模板 <span className="badge badge-绿">已同步</span></div>
    </div>
    <div className="filter-tabs appstore-cats">
      {商店分类.map(c => <button key={c} className={`filter-tab ${分类 === c ? 'active' : ''}`} onClick={() => 设分类(c)}>{c}</button>)}
    </div>
    <div className="app-grid">
      {列表.map(a => <div className="app-card" key={a.名}>
        <div className="app-card-head"><div className="app-icon"><图标 名="应用商店" 尺寸={28} /></div>
          <div className="app-card-title"><span className="app-name">{a.名}</span><span className="app-version">latest</span></div></div>
        <div className="app-card-meta"><span className="badge badge-蓝">{a.分类}</span></div>
        <p className="app-desc">{a.描述}</p>
        <div className="app-card-foot"><button className="btn btn-primary btn-sm">部署</button></div>
      </div>)}
    </div>
    <div className="load-more"><button className="btn">加载更多 ({列表.length} / 63)</button></div>
  </div>
}
