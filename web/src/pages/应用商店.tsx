import { useState } from 'react'
import { 搜索框, 分段, 应用图标 } from '../ui'
import { 图标 } from '../icons'
import { 商店分类, 商店应用 } from '../data'

export function 应用商店页({ 跳转 }: { 跳转: (p: string) => void }) {
  const [分类, 设分类] = useState('全部')
  const [搜索, 设搜索] = useState('')
  const [显示数, 设显示数] = useState(12)

  const 全部 = 商店应用.filter(a =>
    (分类 === '全部' || a.分类 === 分类) && (a.名.includes(搜索) || a.描述.includes(搜索)))
  const 列表 = 全部.slice(0, 显示数)

  // 部署:带着应用名跳到编排页并打开新建表单
  function 部署(名: string) {
    try { sessionStorage.setItem('dockerman:newProject', 名) } catch { /* 隐私模式忽略 */ }
    跳转('/compose')
  }

  return <div className="page">
    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索应用名称或描述..." 值={搜索} 变更={v => { 设搜索(v); 设显示数(12) }} />
        <button className="sort-btn"><span>最新发布</span><图标 名="下箭头" 尺寸={14} /></button>
        <分段 项={商店分类.slice(0, 8)} 当前={分类} 变更={v => { 设分类(v); 设显示数(12) }} />
        <div className="spacer" />
        <span className="chip chip-green"><span className="dot" />商城 CDN</span>
        <span className="chip chip-green"><图标 名="勾选圆" 尺寸={11} />模板已同步</span>
        <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 设分类('全部'); 设显示数(12) }}>
          <图标 名="刷新" 尺寸={15} />
        </button>
      </div>
    </div>
    <div className="appstore-grid">
      {列表.map(a => <article className="app-card" key={a.名}>
        <div className="app-top">
          <应用图标 名称={a.名} 尺寸={40} />
          <div style={{ minWidth: 0 }}>
            <div className="app-name">{a.名}</div>
            <div className="app-ver">latest</div>
          </div>
        </div>
        <div><span className="chip chip-orange">{a.分类}</span></div>
        <p className="app-desc">{a.描述}</p>
        <div className="app-foot"><span /><button className="app-deploy" onClick={() => 部署(a.名)}>部署</button></div>
      </article>)}
      {列表.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1', padding: 50 }}>
        <图标 名="应用商店" 尺寸={28} /><h3>没有匹配的应用</h3><p>换个关键字或分类试试</p>
      </div>}
    </div>
    {显示数 < 全部.length && <div style={{ display: 'flex', justifyContent: 'center' }}>
      <button className="btn" onClick={() => 设显示数(显示数 + 12)}>
        加载更多 ({列表.length} / {全部.length})
      </button>
    </div>}
  </div>
}