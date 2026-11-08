import { useState } from 'react'
import { 搜索框, 应用图标, 用操作, 提示条 } from '../ui'
import { 图标 } from '../icons'
import { 导航应用 } from '../data'

export function 导航页() {
  const [搜索, 设搜索] = useState('')
  const [显示全部, 设显示全部] = useState(true)
  const { 错误, 消息, 执行 } = 用操作()

  // 演示数据里没有「隐藏」标记,这里用名称过滤模拟显示/隐藏切换的效果
  const 基础 = 导航应用.filter(a => a.名.includes(搜索))
  const 列表 = 显示全部 ? 基础 : 基础.slice(0, Math.ceil(基础.length / 2))

  return <div className="page">
    <提示条 错误={错误} 消息={消息} />
    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索应用名称..." 值={搜索} 变更={设搜索} />
        <button className={`btn ${显示全部 ? 'btn-soft' : ''}`} onClick={() => 设显示全部(!显示全部)}>
          <input type="checkbox" checked={!显示全部} readOnly
            style={{ margin: 0, accentColor: 'var(--green-500)' }} />显示隐藏
        </button>
        <div className="spacer" />
        <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 设显示全部(true) }}>
          <图标 名="刷新" 尺寸={15} />
        </button>
        <button className="icon-btn" title="全部展开" onClick={() => 设显示全部(true)}><图标 名="火箭" 尺寸={15} /></button>
        <button className="icon-btn" title="网格视图"><图标 名="网格" 尺寸={15} /></button>
        <button className="btn btn-primary"
          onClick={() => void 执行('add', () => Promise.reject(new Error('自定义导航需要后端存储支持,当前版本尚未接入'))) }>
          <图标 名="加号" 尺寸={15} />添加应用
        </button>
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
          <应用图标 名称={a.名} 尺寸={48} />
          <div className="nav-app-name">{a.名}</div>
          <span className="chip chip-blue">AUTO</span>
          <button className="nav-app-link"
            onClick={() => void 执行('open', () => Promise.reject(new Error('该演示条目没有关联真实地址'))) }>
            <图标 名="链接" 尺寸={12} />内网
          </button>
        </div>)}
        {列表.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1', padding: 40 }}>
          <图标 名="导航页" 尺寸={26} /><h3>没有匹配的应用</h3><p>换个关键字试试</p>
        </div>}
      </div>
    </section>
  </div>
}