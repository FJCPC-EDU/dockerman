import { useState } from 'react'
import { 统计行, 搜索框, 空状态, 用操作, 提示条 } from '../ui'
import { 图标 } from '../icons'

export function 定时任务页() {
  const [搜索, 设搜索] = useState('')
  const { 错误, 消息, 执行 } = 用操作()

  return <div className="page">
    <提示条 错误={错误} 消息={消息} />
    <统计行 列数={4} 项={[
      { 图标名: '时钟', 值: 0, 标签: '全部任务', 提示: '已登记的后台调度', 色调: 'blue' },
      { 图标名: '勾选圆', 值: 0, 标签: '已启用', 提示: '当前参与调度', 色调: 'green' },
      { 图标名: '容器', 值: 0, 标签: '容器任务', 提示: '启动、停止与重启', 色调: 'green' },
      { 图标名: '警告圆', 值: 0, 标签: '最近失败', 提示: '最近运行正常', 色调: 'gray' },
    ]} />
    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索任务名称、类型、调度或目标..." 值={搜索} 变更={设搜索} />
        <div className="spacer" />
        <button className="btn" onClick={() => void 执行('reload', () => Promise.resolve(), '已刷新任务列表')}>
          <图标 名="刷新" 尺寸={14} />刷新
        </button>
        <button className="btn btn-primary"
          onClick={() => void 执行('new', () => Promise.reject(new Error('定时调度依赖后端任务框架,当前版本尚未接入'))) }>
          <图标 名="加号" 尺寸={15} />新建任务
        </button>
      </div>
    </div>
    <section className="card" style={{ minHeight: 400 }}>
      <空状态 图标名="立方体" 标题={搜索 ? '没有匹配的任务' : '暂无定时任务'}
        说明={搜索 ? '换个关键字试试' : '创建任务后，系统会按调度计划在后台执行'} 按钮={搜索 ? undefined : '新建任务'} />
    </section>
  </div>
}