import { useState } from 'react'
import { 导航 } from './data'
import { 侧边栏, 顶栏, 移动端底栏 } from './Shell'
import { 仪表盘页 } from './pages/仪表盘'
import { 导航页 } from './pages/导航页'
import { 应用商店页 } from './pages/应用商店'
import { 教程页 } from './pages/教程'
import { 定时任务页 } from './pages/定时任务'
import { 空间清理页 } from './pages/空间清理'
import { 列表页视图 } from './pages/列表页'
import { 设置页 } from './pages/设置'

const 主题列表 = ['forest', 'violet', 'amber', 'periwinkle', 'magenta', 'mocha', 'orchid', 'tangerine']

export default function App() {
  const [路径, 设路径] = useState(() => {
    const p = location.pathname
    return (导航.some(n => n.路径 === p) || p === '/settings') ? p : '/'
  })
  const [折叠, 设折叠] = useState(false)
  const [主题序号, 设主题序号] = useState(0)
  const 主题 = 主题列表[主题序号]
  document.documentElement.setAttribute('data-theme', 主题)

  function 切换(p: string) {
    设路径(p)
    history.replaceState(null, '', p)
    window.scrollTo(0, 0)
  }

  let 内容
  switch (路径) {
    case '/': 内容 = <仪表盘页 />; break
    case '/navigation': 内容 = <导航页 />; break
    case '/appstore': 内容 = <应用商店页 />; break
    case '/tutorials': 内容 = <教程页 />; break
    case '/scheduled-tasks': 内容 = <定时任务页 />; break
    case '/cleanup': 内容 = <空间清理页 />; break
    case '/settings': 内容 = <设置页 />; break
    default: 内容 = <列表页视图 路径={路径} />
  }

  return <div className="layout">
    <侧边栏 当前={路径} 切换={切换} 折叠={折叠} 切折叠={() => 设折叠(!折叠)} />
    <div className={`layout-main ${折叠 ? 'sidebar-collapsed' : ''}`}>
      <顶栏 当前={路径} 切换={切换} 切主题={() => 设主题序号((主题序号 + 1) % 主题列表.length)} />
      <main className="layout-content" id="main-content">
        <div className="content-wrapper"><div className="resource-workbench"><div className="resource-workbench__body">{内容}</div></div></div>
      </main>
    </div>
    <移动端底栏 当前={路径} 切换={切换} />
  </div>
}
