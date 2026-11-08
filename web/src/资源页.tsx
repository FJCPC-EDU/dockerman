import { useState } from 'react'
import type { ReactNode } from 'react'
import { 图标 } from './icons'
import { 统计行, 搜索框, 排序按钮, 分段, 视图切换, 分页, 空状态 } from './ui'
import type { 色调 } from './ui'

export interface 资源页配置 {
  统计: { 图标名: string; 值: ReactNode; 标签: string; 提示?: string; 色调?: 色调 }[]
  统计列数?: 4 | 5 | 6
  搜索占位: string
  排序: string
  分组?: { 项: { 标签: string; 数量?: number }[]; 当前?: string; 变更?: (v: string) => void }[]
  右侧上?: ReactNode
  右侧?: ReactNode
  主按钮?: { 标签: string; 图标?: string; 点击?: () => void }
  单行工具栏?: boolean
  列: { 键: string; 标题: string; 排序?: boolean; 宽?: string; 渲染: (行: any, i: number) => ReactNode }[]
  行: any[]
  详情?: (行: any) => ReactNode
  空文本?: string
  空说明?: string
  空按钮?: string
}

export function 资源页({ 配置, 选中: 外部选中, on选中 }: { 配置: 资源页配置; 选中?: number; on选中?: (i: number) => void }) {
  const [内部选中, 设内部选中] = useState(0)
  const 选中 = 外部选中 ?? 内部选中
  const 设选中 = (i: number) => { 设内部选中(i); on选中?.(i) }
  const 行数 = 配置.行.length
  return <div className="page">
    <统计行 项={配置.统计} 列数={配置.统计列数 ?? 4} />
    <div className="toolbar">
      {配置.单行工具栏 ? <div className="toolbar-row">
        <搜索框 占位={配置.搜索占位} />
        <排序按钮 当前={配置.排序} />
        {配置.分组?.map((g, i) => <分段 key={i} {...g} />)}
        <div className="spacer" />
        {配置.右侧}
        {配置.右侧上}
        <视图切换 />
        <button className="icon-btn" title="刷新"><图标 名="刷新" 尺寸={15} /></button>
        <button className="icon-btn" title="更多"><图标 名="更多竖" 尺寸={15} /></button>
        {配置.主按钮 && <button className="btn btn-primary" onClick={配置.主按钮.点击}><图标 名={配置.主按钮.图标 || '加号'} 尺寸={15} />{配置.主按钮.标签}</button>}
      </div> : <>
        <div className="toolbar-row">
          <搜索框 占位={配置.搜索占位} />
          <排序按钮 当前={配置.排序} />
          {配置.分组?.[0] && <分段 {...配置.分组[0]} />}
          {配置.右侧上 && <><div className="spacer" />{配置.右侧上}</>}
        </div>
        <div className="toolbar-row">
          {配置.分组?.slice(1).map((g, i) => <分段 key={i} {...g} />)}
          <div className="spacer" />
          {配置.右侧}
          <视图切换 />
          <button className="icon-btn" title="刷新"><图标 名="刷新" 尺寸={15} /></button>
          <button className="icon-btn" title="更多"><图标 名="更多竖" 尺寸={15} /></button>
          {配置.主按钮 && <button className="btn btn-primary" onClick={配置.主按钮.点击}><图标 名={配置.主按钮.图标 || '加号'} 尺寸={15} />{配置.主按钮.标签}</button>}
        </div>
      </>}
    </div>
    <div className={配置.详情 && 行数 > 0 ? 'split' : 'split full'}>
      <div className="table-panel">
        <div className="table-scroll">
          <table className="data">
            <thead><tr>
              <th className="col-check"><input type="checkbox" aria-label="全选" /></th>
              {配置.列.map(c => <th key={c.键} style={c.宽 ? { width: c.宽 } : undefined}>{c.标题}{c.排序 && <span className="sort"><图标 名="排序" 尺寸={11} /></span>}</th>)}
            </tr></thead>
            <tbody>
              {行数 === 0 ? <tr><td colSpan={配置.列.length + 1} style={{ padding: 0 }}>
                <空状态 图标名="扬声器" 标题={配置.空文本 || '暂无数据'} 说明={配置.空说明} 按钮={配置.空按钮} />
              </td></tr>
                : 配置.行.map((行, i) => <tr key={i} className={i === 选中 ? 'selected' : ''} onClick={() => 设选中(i)}>
                  <td className="col-check cell-check"><input type="checkbox" aria-label="选择" onClick={e => e.stopPropagation()} /></td>
                  {配置.列.map(c => <td key={c.键} style={c.宽 ? { width: c.宽 } : undefined}>{c.渲染(行, i)}</td>)}
                </tr>)}
            </tbody>
          </table>
        </div>
        <分页 总数={行数} />
      </div>
      {配置.详情 && 行数 > 0 && 配置.详情(配置.行[选中])}
    </div>
  </div>
}