import { 图标 } from '../icons'

export function 教程页() {
  return <div className="page">
    <div className="tutorial-layout">
      <section className="card tut-list">
        <div className="tut-list-head">
          <div>
            <h2 className="tut-title">教程中心</h2>
            <div className="tut-sub">自定义 RSS 教程</div>
          </div>
          <button className="icon-btn" title="刷新"><图标 名="刷新" 尺寸={15} /></button>
        </div>
        <div className="search-field" style={{ maxWidth: '100%' }}>
          <图标 名="搜索" 尺寸={15} />
          <input placeholder="搜索教程" />
        </div>
        <div className="tut-empty">
          <图标 名="教程" 尺寸={20} />
          <span>暂无教程，请在设置中配置教程 RSS 地址</span>
        </div>
      </section>
      <section className="card tut-content">
        <图标 名="教程" 尺寸={26} />
        <span>选择一篇教程开始阅读</span>
      </section>
    </div>
  </div>
}