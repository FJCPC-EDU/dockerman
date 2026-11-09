import { useEffect, useState } from 'react'
import { 导航 } from './data'
import { 图标 } from './icons'
import { api } from './api'

export function 侧边栏({ 当前, 切换, 折叠, 切折叠, 移动展开, 关移动 }: {
  当前: string; 切换: (p: string) => void; 折叠: boolean; 切折叠: () => void; 移动展开: boolean; 关移动: () => void
}) {
  const 分组 = [...new Set(导航.map(n => n.分组))]
  const [在线, 设在线] = useState<boolean | null>(null)
  const [隐藏, 设隐藏] = useState<Record<string, boolean>>({})
  useEffect(() => {
    api.健康().then(h => 设在线(h.ok)).catch(() => 设在线(false))
    const 读隐藏 = () => api.读取KV().then(kv => {
      try { 设隐藏(JSON.parse(kv['sidebar.hidden'] || '{}')) } catch { /* 忽略损坏的配置 */ }
    }).catch(() => {})
    读隐藏()
    window.addEventListener('dockerman:kv', 读隐藏)
    return () => window.removeEventListener('dockerman:kv', 读隐藏)
  }, [])

  return <aside className={`sidebar ${折叠 ? 'collapsed' : ''} ${移动展开 ? 'open' : ''}`} role="navigation" aria-label="主导航">
    <div className="sidebar-header">
      <div className="logo" onClick={() => 切换('/')} tabIndex={0} role="button" aria-label="返回首页">
        <div className="logo-mark">D</div>
        {!折叠 && <span className="logo-text">Dockerman</span>}
      </div>
    </div>
    <button className="collapse-btn" onClick={切折叠} title={折叠 ? '展开侧边栏' : '收起侧边栏'} aria-label={折叠 ? '展开侧边栏' : '收起侧边栏'}>
      <图标 名={折叠 ? '右箭头' : '左箭头'} 尺寸={12} />
    </button>
    <nav className="sidebar-nav" aria-label="侧边栏导航菜单">
      {分组.map(g => <div className="nav-section" key={g}>
        {!折叠 && <div className="nav-section-title">{g}</div>}
        <ul className="nav-list">
          {导航.filter(n => n.分组 === g && !隐藏[n.路径.replace(/^\//, '')]).map(n => <li key={n.路径}
            className={`nav-item ${当前 === n.路径 ? 'nav-item-active' : ''}`}
            tabIndex={0} role="link" aria-label={n.标签} aria-current={当前 === n.路径 ? 'page' : undefined}
            onClick={() => { 切换(n.路径); 关移动() }} title={折叠 ? n.名称 : undefined}>
            <div className="nav-icon"><图标 名={n.名称} 尺寸={19} /></div>
            {!折叠 && <span className="nav-label">{n.名称}</span>}
          </li>)}
        </ul>
      </div>)}
    </nav>
    <div className="sidebar-footer">
      <div className="footer-card">
        <div className="footer-row"><span className={`status-dot ${在线 ? 'is-success' : 'is-warning'}`} /><span>{在线 === null ? '检测引擎…' : 在线 ? '商城 CDN' : '引擎未连接'}</span></div>
        {!折叠 && <div className="edition-line">本地版</div>}
      </div>
    </div>
  </aside>
}

export function 顶栏({ 当前, 切换, 切主题, 开移动, 开搜索, 开通知, 通知数 }: {
  当前: string; 切换: (p: string) => void; 切主题: () => void; 开移动: () => void
  开搜索: () => void; 开通知: () => void; 通知数: number
}) {
  const 项 = 导航.find(n => n.路径 === 当前)
  const 标题 = 当前 === '/settings' ? '设置' : (项?.标签 || '概览')
  return <header className="header" role="banner">
    <div className="header-left">
      <button className="menu-btn" aria-label="打开侧边栏" onClick={开移动}><图标 名="列表" 尺寸={18} /></button>
      <nav className="breadcrumb" aria-label="面包屑导航">
        <span className="breadcrumb-item" onClick={() => 切换('/')} tabIndex={0} role="link">首页</span>
        <span className="breadcrumb-sep"><图标 名="右箭头" 尺寸={13} /></span>
        <span className="breadcrumb-item current" aria-current="page">{标题}</span>
      </nav>
    </div>
    <div className="header-center">
      <button className="search-trigger" onClick={开搜索} aria-label="打开全局搜索">
        <图标 名="搜索" 尺寸={16} className="search-icon" />
        <span className="search-placeholder">全局搜索...</span>
        <div className="kbd-group"><span className="kbd">⌘</span><span className="kbd">K</span></div>
      </button>
    </div>
    <div className="header-right">
      <a className="pill-btn" href="https://github.com/WJMA-GIT/dockerman" target="_blank" rel="noopener noreferrer"
        title="打开项目仓库"><图标 名="信息圆" 尺寸={15} />项目仓库</a>
      <button className="ghost-btn" title="切换主题" aria-label="切换主题" onClick={切主题}><图标 名="月亮" 尺寸={18} /></button>
      <button className="ghost-btn" title="通知" aria-label="查看通知" onClick={开通知}>
        <图标 名="铃铛" 尺寸={18} />{通知数 > 0 && <span className="badge-dot">{通知数}</span>}
      </button>
      <button className="ghost-btn" title="设置" aria-label="打开设置" onClick={() => 切换('/settings')}><图标 名="设置" 尺寸={18} /></button>
      <button className="plus-btn" title="全局搜索" aria-label="打开全局搜索" onClick={开搜索}><图标 名="加号" 尺寸={18} /></button>
    </div>
  </header>
}

export function 移动端底栏({ 当前, 切换, 开移动 }: { 当前: string; 切换: (p: string) => void; 开移动: () => void }) {
  const 项 = [
    { 名: '仪表盘', 路径: '/' }, { 名: '容器', 路径: '/containers' },
    { 名: 'Compose', 路径: '/compose' }, { 名: '应用商店', 路径: '/appstore' },
  ]
  return <nav className="mobile-dock" role="navigation" aria-label="移动端底部导航">
    <div className="dock-items">
      {项.map(i => <button key={i.路径} className={`dock-item ${当前 === i.路径 ? 'active' : ''}`}
        aria-label={i.名} aria-current={当前 === i.路径 ? 'page' : undefined} onClick={() => 切换(i.路径)}>
        <图标 名={i.名} 尺寸={20} /><span>{i.名 === '应用商店' ? '商店' : i.名}</span>
      </button>)}
      <button className="dock-item" aria-label="更多" onClick={开移动}><图标 名="更多" 尺寸={20} /><span>更多</span></button>
    </div>
  </nav>
}