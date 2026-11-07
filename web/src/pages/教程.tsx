import { 图标 } from '../icons'

export function 教程页() {
  return <div className="tutorials-page">
    <div className="tutorials-sidebar">
      <div className="tutorials-head"><h1 className="page-title">教程中心</h1><span className="badge badge-灰">自定义 RSS 教程</span></div>
      <div className="search-box"><图标 名="搜索" 尺寸={16} /><input placeholder="搜索教程" /></div>
      <div className="tutorials-empty">暂无教程，请在设置中配置教程 RSS 地址</div>
    </div>
    <div className="tutorials-content"><div className="empty-state large"><图标 名="教程" 尺寸={40} /><div>选择一篇教程开始阅读</div></div></div>
  </div>
}
