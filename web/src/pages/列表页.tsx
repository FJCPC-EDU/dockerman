import { useState } from 'react'
import { 列表页 } from '../data'
import { 统计条, 工具栏, 数据表, 分页 } from '../components'

export function 列表页视图({ 路径 }: { 路径: string }) {
  const 配置 = 列表页[路径]
  const [筛选, 设筛选] = useState(配置.筛选[0])
  const [搜索, 设搜索] = useState('')
  if (!配置) return <div className="empty-state large">页面不存在</div>
  return <div className="resource-page">
    <统计条 项={配置.统计} />
    <div className="toolbar">
      <工具栏 配置={配置} 筛选={筛选} 设筛选={设筛选} 搜索={搜索} 设搜索={设搜索} />
    </div>
    <div className="table-panel"><数据表 配置={配置} 搜索={搜索} />{配置.分页 && <分页 总数={配置.行.length} />}</div>
  </div>
}
