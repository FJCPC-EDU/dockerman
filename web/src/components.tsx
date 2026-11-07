import { useState } from 'react'
import type { ReactNode } from 'react'
import { 图标 } from './icons'
import type { 列表页配置 } from './data'

export function 徽章({ 文本, 色调 = '灰' }: { 文本: string; 色调?: '绿' | '灰' | '红' | '黄' | '蓝' }) {
  return <span className={`badge badge-${色调}`}>{文本}</span>
}

export function 状态徽章({ 状态 }: { 状态: string }) {
  const 色调 = /运行|成功|使用中|已启用/.test(状态) ? '绿' : /停止|失败|未使用|空闲/.test(状态) ? '灰' : /不健康|警告|异常/.test(状态) ? '黄' : '蓝'
  return <徽章 文本={状态} 色调={色调 as '绿' | '灰' | '红' | '黄' | '蓝'} />
}

export function 统计条({ 项 }: { 项: { 值: string | number; 标签: string; 提示: string }[] }) {
  return <div className="stats-strip">
    {项.map((s, i) => <div className="stats-strip-item" key={i}>
      <div className="stats-strip-value">{s.值}</div>
      <div className="stats-strip-label">{s.标签}</div>
      <div className="stats-strip-hint">{s.提示}</div>
    </div>)}
  </div>
}

export function 筛选标签({ 项, 当前, 变更 }: { 项: string[]; 当前: string; 变更: (v: string) => void }) {
  return <div className="filter-tabs">
    {项.map(t => <button key={t} className={`filter-tab ${当前 === t ? 'active' : ''}`} onClick={() => 变更(t)}>{t}</button>)}
  </div>
}

export function 工具栏({ 配置, 筛选, 设筛选, 搜索, 设搜索 }: {
  配置: 列表页配置; 筛选: string; 设筛选: (v: string) => void; 搜索: string; 设搜索: (v: string) => void
}) {
  return <>
    <div className="toolbar-top">
      <div className="toolbar-sort"><图标 名="排序" 尺寸={14} /><select className="sort-select" defaultValue={配置.排序?.[0]}>
        {(配置.排序 || ['默认排序']).map(s => <option key={s}>{s}</option>)}
      </select></div>
      <div className="toolbar-spacer" />
      <div className="search-box"><图标 名="搜索" 尺寸={16} /><input placeholder={配置.搜索占位} value={搜索} onChange={e => 设搜索(e.target.value)} /></div>
      {配置.次要按钮?.map(b => <button className="btn" key={b}>{b}</button>)}
      {配置.主按钮 && <button className="btn btn-primary"><图标 名="加号" 尺寸={16} />{配置.主按钮}</button>}
    </div>
    <筛选标签 项={配置.筛选} 当前={筛选} 变更={设筛选} />
  </>
}

export function 数据表({ 配置, 搜索 }: { 配置: 列表页配置; 搜索: string }) {
  const 行 = 搜索 ? 配置.行.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(搜索.toLowerCase()))) : 配置.行
  return <div className="table-wrapper">
    <table className="data-table">
      <thead><tr>{配置.列.map(c => <th key={c.键}>{c.标题}{c.可排序 && <图标 名="排序" 尺寸={12} className="th-sort" />}</th>)}</tr></thead>
      <tbody>
        {行.length === 0 ? <tr><td colSpan={配置.列.length}><div className="empty-state"><图标 名="容器" 尺寸={32} /><div>{配置.空文本 || '暂无数据'}</div><button className="btn btn-primary">新建</button></div></td></tr>
          : 行.map((r, i) => <tr key={i}>{配置.列.map(c => <td key={c.键}>
            {c.键 === '状态' || c.键 === '运行状态' ? <状态徽章 状态={String(r[c.键])} />
              : c.键 === '操作' ? <div className="row-actions">{String(r[c.键] || '-') !== '-' && <button className="btn btn-ghost btn-sm">{String(r[c.键])}</button>}<button className="btn btn-ghost btn-sm" title="更多"><图标 名="更多" 尺寸={14} /></button></div>
                : c.键 === '名' ? <div className="cell-name"><span className="cell-name-main">{String(r[c.键])}</span></div>
                  : <span className={/id|路径|镜像|子网|网关|服务/.test(c.键) ? 'cell-mono' : ''}>{String(r[c.键] ?? '-')}</span>}
          </td>)}</tr>)}
      </tbody>
    </table>
  </div>
}

export function 分页({ 总数 }: { 总数: number }) {
  const [每页, 设每页] = useState(10)
  return <div className="pagination">
    <span>共 {总数} 条</span>
    <select value={每页} onChange={e => 设每页(Number(e.target.value))}>
      {[10, 20, 50, 100].map(n => <option key={n} value={n}>每页 {n}条</option>)}
    </select>
    <div className="page-controls"><button className="page-btn" disabled><图标 名="左箭头" 尺寸={14} /></button><span className="page-info">1 / 1</span><button className="page-btn" disabled><图标 名="右箭头" 尺寸={14} /></button></div>
  </div>
}

export function 卡片({ 标题, 右侧, children, className = '' }: { 标题?: string; 右侧?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>
    {(标题 || 右侧) && <div className="card-head"><h2 className="section-title">{标题}</h2>{右侧}</div>}
    <div className="card-body">{children}</div>
  </section>
}

export function 错误提示({ 文本 }: { 文本: string }) { return <div className="alert-error" role="alert">⚠ {文本}</div> }
export function 成功提示({ 文本 }: { 文本: string }) { return <div className="alert-ok" role="status">✓ {文本}</div> }
export function 格式化大小(字节: number): string {
  if (字节 < 1024 ** 2) return `${(字节 / 1024).toFixed(1)} KB`
  if (字节 < 1024 ** 3) return `${(字节 / 1024 ** 2).toFixed(1)} MB`
  return `${(字节 / 1024 ** 3).toFixed(2)} GB`
}
