import { useEffect, useState } from 'react'
import { 导航 } from './data'
import { 登录页 } from './登录页'
import { api, 设认证令牌, 取认证令牌 } from './api'
import { 侧边栏, 顶栏, 移动端底栏 } from './Shell'
import { 全局搜索, 通知面板 } from './搜索'
import { 仪表盘页 } from './pages/仪表盘'
import { 导航页 } from './pages/导航页'
import { 应用商店页 } from './pages/应用商店'
import { 教程页 } from './pages/教程'
import { 定时任务页 } from './pages/定时任务'
import { 空间清理页 } from './pages/空间清理'
import { 容器页 } from './pages/容器'
import { 镜像页 } from './pages/镜像'
import { 编排页 } from './pages/编排'
import { 数据卷页, 网络页 } from './pages/卷与网络'
import { 端口页 } from './pages/端口'
import { 设置页 } from './pages/设置'

const 主题列表 = ['forest', 'violet', 'amber', 'periwinkle', 'magenta', 'mocha', 'orchid', 'tangerine']

export default function App() {
  // 认证门禁:默认关闭时 null 状态直接放行;开启后校验令牌,失败显示登录页。
  const [认证, 设认证] = useState<{ enabled: boolean; username: string } | null>(null)
  const [已登录, 设已登录] = useState(false)
  const [路径, 设路径] = useState(() => {
    const p = location.pathname
    return (导航.some(n => n.路径 === p) || p === '/settings') ? p : '/'
  })

  useEffect(() => {
    api.认证状态().then(st => {
      if (!st.enabled) { 设认证(st); 设已登录(true); return }
      设认证(st)
      if (!取认证令牌()) { 设已登录(false); return }
      api.当前用户().then(() => 设已登录(true)).catch(() => { 设认证令牌(''); 设已登录(false) })
    }).catch(() => { 设认证({ enabled: false, username: 'admin' }); 设已登录(true) })
    const on401 = () => { 设认证令牌(''); 设已登录(false) }
    window.addEventListener('dockerman:unauthorized', on401)
    return () => window.removeEventListener('dockerman:unauthorized', on401)
  }, [])
  const [折叠, 设折叠] = useState(false)
  const [移动展开, 设移动展开] = useState(false)
  const [主题序号, 设主题序号] = useState(0)
  // 从持久化配置恢复主题;设置页切换后同步
  useEffect(() => {
    const 应用 = (名: string) => {
      const i = 主题列表.indexOf(名)
      if (i >= 0) 设主题序号(i)
    }
    api.读取KV().then(kv => { if (kv['ui.theme']) 应用(kv['ui.theme']) }).catch(() => {})
    const on变更 = () => api.读取KV().then(kv => { if (kv['ui.theme']) 应用(kv['ui.theme']) }).catch(() => {})
    window.addEventListener('dockerman:theme', on变更)
    return () => window.removeEventListener('dockerman:theme', on变更)
  }, [])
  const [搜索打开, 设搜索打开] = useState(false)
  const [通知打开, 设通知打开] = useState(false)
  const [未读数, 设未读数] = useState(0)
  const 刷未读 = () => api.通知摘要().then(s => 设未读数(s.unread)).catch(() => {})
  useEffect(() => {
    刷未读()
    const t = setInterval(刷未读, 30000)
    return () => clearInterval(t)
  }, [])

  const 主题 = 主题列表[主题序号]
  document.documentElement.setAttribute('data-theme', 主题)

  // Ctrl/Cmd+K 打开全局搜索
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        设搜索打开(v => !v)
      }
      if (e.key === 'Escape') { 设搜索打开(false); 设通知打开(false) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function 切换(p: string) {
    设路径(p)
    history.replaceState(null, '', p)
    window.scrollTo(0, 0)
  }

  let 内容
  switch (路径) {
    case '/': 内容 = <仪表盘页 跳转={切换} />; break
    case '/navigation': 内容 = <导航页 />; break
    case '/appstore': 内容 = <应用商店页 跳转={切换} />; break
    case '/tutorials': 内容 = <教程页 />; break
    case '/scheduled-tasks': 内容 = <定时任务页 />; break
    case '/cleanup': 内容 = <空间清理页 />; break
    case '/containers': 内容 = <容器页 />; break
    case '/images': 内容 = <镜像页 />; break
    case '/compose': 内容 = <编排页 />; break
    case '/volumes': 内容 = <数据卷页 />; break
    case '/networks': 内容 = <网络页 />; break
    case '/ports': 内容 = <端口页 />; break
    case '/settings': 内容 = <设置页 />; break
    default: 内容 = <仪表盘页 跳转={切换} />
  }

  // 认证门禁:未加载完显示占位;认证已启用但未登录时显示登录页。
  // 默认关闭时 认证.enabled=false,始终直接放行(自动迭代/E2E 链路零改动)。
  if (认证 === null) return <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: 'var(--ink-2)' }}>正在加载…</div>
  if (认证.enabled && !已登录) return <登录页 完成后={() => 设已登录(true)} />

  return <div className="layout">
    <侧边栏 当前={路径} 切换={切换} 折叠={折叠} 切折叠={() => 设折叠(!折叠)}
      移动展开={移动展开} 关移动={() => 设移动展开(false)} />
    <div className="layout-main">
      <顶栏 当前={路径} 切换={切换} 切主题={() => {
        const 下一个 = (主题序号 + 1) % 主题列表.length
        设主题序号(下一个)
        void api.写KV('ui.theme', 主题列表[下一个]).catch(() => {})
      }}
        开移动={() => 设移动展开(true)}
        开搜索={() => 设搜索打开(true)} 开通知={() => 设通知打开(true)} 通知数={未读数} />
      <main className="layout-content" id="main-content">{内容}</main>
    </div>
    <移动端底栏 当前={路径} 切换={切换} 开移动={() => 设移动展开(true)} />
    <全局搜索 打开={搜索打开} 关闭={() => 设搜索打开(false)} 跳转={切换} />
    <通知面板 打开={通知打开} 关闭={() => 设通知打开(false)} 跳转={切换} 变更={刷未读} />
  </div>
}