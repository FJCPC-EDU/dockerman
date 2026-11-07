import { 图标 } from '../icons'
import { 统计条 } from '../components'

export function 定时任务页() {
  return <div className="simple-list-page">
    <统计条 项={[
      { 值: 0, 标签: '全部任务', 提示: '已登记的后台调度' },
      { 值: 0, 标签: '已启用', 提示: '当前参与调度' },
      { 值: 0, 标签: '容器任务', 提示: '启动、停止与重启' },
      { 值: 0, 标签: '最近失败', 提示: '最近运行正常' },
    ]} />
    <div className="toolbar-top">
      <div className="search-box"><图标 名="搜索" 尺寸={16} /><input placeholder="搜索任务名称、类型、调度或目标..." /></div>
      <div className="toolbar-spacer" />
      <button className="btn"><图标 名="刷新" 尺寸={16} />刷新</button>
      <button className="btn btn-primary"><图标 名="加号" 尺寸={16} />新建任务</button>
    </div>
    <div className="empty-state large"><图标 名="定时任务" 尺寸={40} /><h3>暂无定时任务</h3><p>创建任务后，系统会按调度计划在后台执行</p><button className="btn btn-primary">新建任务</button></div>
  </div>
}
