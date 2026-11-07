import { useState } from 'react'
import { 导航应用 } from '../data'
import { 图标 } from '../icons'

export function 导航页() {
  const [显示隐藏, 设显示隐藏] = useState(false)
  const [搜索, 设搜索] = useState('')
  const 列表 = 导航应用.filter(a => a.名.includes(搜索))
  return <div className="nav-page">
    <div className="nav-toolbar">
      <label className="switch-label"><input type="checkbox" checked={显示隐藏} onChange={e => 设显示隐藏(e.target.checked)} /><span>显示隐藏</span></label>
      <div className="search-box"><图标 名="搜索" 尺寸={16} /><input placeholder="搜索应用名称..." value={搜索} onChange={e => 设搜索(e.target.value)} /></div>
      <button className="btn btn-primary"><图标 名="加号" 尺寸={16} />添加应用</button>
      <button className="btn">内网</button>
    </div>
    <div className="nav-group"><h3 className="nav-group-title">未分类 <span className="count">{列表.length}</span></h3>
      <div className="nav-apps">
        {列表.map(a => <div className="nav-app" key={a.名}>
          <div className="nav-app-icon"><图标 名="容器" 尺寸={22} /></div>
          <div className="nav-app-info"><span className="nav-app-name">{a.名}</span><span className="nav-app-meta">{a.来源} · {a.网络}</span></div>
          <button className="btn btn-ghost btn-sm" title="编辑"><图标 名="更多" 尺寸={16} /></button>
        </div>)}
      </div>
    </div>
  </div>
}
