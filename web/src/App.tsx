import { useEffect, useState } from 'react'
import { api } from './api'
import type { 页面 } from './types'
import { 总览页 } from './pages/总览'
import { 容器页 } from './pages/容器'
import { 镜像页 } from './pages/镜像'
import { 编排页 } from './pages/编排'
import { 卷页, 网络页 } from './pages/卷与网络'
import { 设置页 } from './pages/设置'

const 导航: { 键: 页面; 图标: string }[] = [
  { 键: '总览', 图标: '▦' }, { 键: '容器', 图标: '▣' }, { 键: '镜像', 图标: '◈' },
  { 键: '编排', 图标: '☷' }, { 键: '卷', 图标: '▤' }, { 键: '网络', 图标: '⌘' }, { 键: '设置', 图标: '⚙' },
]

export default function App() {
  const [页面, 设页面] = useState<页面>('总览')
  const [在线, 设在线] = useState<boolean | null>(null)

  useEffect(() => {
    api.健康().then(h => 设在线(h.ok)).catch(() => 设在线(false))
    const t = setInterval(() => api.健康().then(h => 设在线(h.ok)).catch(() => 设在线(false)), 30000)
    return () => clearInterval(t)
  }, [])

  return <div className="app">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">D</span><div><div className="brand-name">Dockerman</div><div className="brand-sub">Docker 管理工具</div></div></div>
      <nav>{导航.map(n => <button key={n.键} className={`nav-item ${页面 === n.键 ? 'active' : ''}`} onClick={() => 设页面(n.键)}>
        <span className="nav-icon">{n.图标}</span><span>{n.键}</span>
      </button>)}</nav>
      <div className="sidebar-foot">
        <div className={`status ${在线 === null ? '' : 在线 ? 'ok' : 'bad'}`}>
          <span className="dot" />{在线 === null ? '检测中…' : 在线 ? '引擎已连接' : '引擎未连接'}
        </div>
      </div>
    </aside>
    <main className="main">
      <header className="topbar"><h1>{页面}</h1><span className="topbar-sub">Dockerman</span></header>
      <div className="content" key={页面}>
        {页面 === '总览' && <总览页 />}
        {页面 === '容器' && <容器页 />}
        {页面 === '镜像' && <镜像页 />}
        {页面 === '编排' && <编排页 />}
        {页面 === '卷' && <卷页 />}
        {页面 === '网络' && <网络页 />}
        {页面 === '设置' && <设置页 />}
      </div>
    </main>
  </div>
}
