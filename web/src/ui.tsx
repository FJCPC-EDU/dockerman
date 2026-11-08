import type { ReactNode } from 'react'
import { useState } from 'react'
import { 图标 } from './icons'

// 通用"执行动作 + 提示"钩子:统一错误/成功提示,失败时返回 false。
export function 用操作() {
  const [错误, 设错误] = useState('')
  const [消息, 设消息] = useState('')
  const [忙, 设忙] = useState('')
  async function 执行(标记: string, 动作: () => Promise<unknown>, 成功?: string) {
    设错误(''); 设消息(''); 设忙(标记)
    try {
      await 动作()
      if (成功) 设消息(成功)
      return true
    } catch (e) {
      设错误((e as Error).message)
      return false
    } finally { 设忙('') }
  }
  return { 错误, 消息, 忙, 执行 }
}

export function 提示条({ 错误, 消息 }: { 错误: string; 消息: string }) {
  return <>
    {错误 && <div className="notice err">⚠ {错误}</div>}
    {消息 && <div className="notice ok">✓ {消息}</div>}
  </>
}

export type 色调 = 'green' | 'blue' | 'orange' | 'red' | 'gray' | 'violet' | 'cyan'

export function 统计卡({ 图标名, 值, 标签, 提示, 色调 = 'green', 图标在右 }: {
  图标名: string; 值: ReactNode; 标签: string; 提示?: string; 色调?: 色调; 图标在右?: boolean
}) {
  const 图标元素 = <div className={`stat-icon tone-${色调}`}><图标 名={图标名} 尺寸={17} /></div>
  return <div className="stat-card">
    {!图标在右 && 图标元素}
    <div className="stat-body">
      <div className="stat-line"><span className="stat-value">{值}</span><span className="stat-label">{标签}</span></div>
      {提示 && <div className="stat-hint">{提示}</div>}
    </div>
    {图标在右 && 图标元素}
  </div>
}

export function 统计行({ 项, 列数 = 4, 图标在右 }: { 项: { 图标名: string; 值: ReactNode; 标签: string; 提示?: string; 色调?: 色调 }[]; 列数?: 4 | 5 | 6; 图标在右?: boolean }) {
  return <div className={`stats-row cols-${列数}`}>
    {项.map((i, n) => <统计卡 key={n} {...i} 图标在右={图标在右} />)}
  </div>
}

export function 搜索框({ 占位, 值, 变更 }: { 占位: string; 值?: string; 变更?: (v: string) => void }) {
  return <div className="search-field">
    <图标 名="搜索" 尺寸={15} />
    <input placeholder={占位} value={值 ?? ''} onChange={e => 变更?.(e.target.value)} />
  </div>
}

export function 排序按钮({ 当前 }: { 当前: string }) {
  return <button className="sort-btn"><图标 名="排序" 尺寸={14} /><span>{当前}</span><图标 名="下箭头" 尺寸={14} /></button>
}

export function 分段({ 项, 当前, 变更 }: { 项: { 标签: string; 数量?: number }[]; 当前?: string; 变更?: (v: string) => void }) {
  return <div className="segmented">
    {项.map(t => <button key={t.标签} className={`seg ${(!当前 && t.数量 === undefined ? false : 当前 === t.标签) ? 'active' : ''}`}
      onClick={() => 变更?.(t.标签)}>
      {t.标签}{t.数量 !== undefined && <span className="num">{t.数量}</span>}
    </button>)}
  </div>
}

export function 视图切换() {
  return <div className="view-toggles">
    <button className="view-toggle active" title="网格视图"><图标 名="网格" 尺寸={14} /></button>
    <button className="view-toggle" title="列表视图"><图标 名="列表" 尺寸={14} /></button>
  </div>
}

export function 工具栏({ 搜索占位, 排序, 分组, 右侧, 主按钮 }: {
  搜索占位: string
  排序?: string
  分组?: { 项: { 标签: string; 数量?: number }[]; 当前?: string; 变更?: (v: string) => void }[]
  右侧?: ReactNode
  主按钮?: { 标签: string; 图标?: string }
}) {
  return <div className="toolbar">
    <div className="toolbar-row">
      <搜索框 占位={搜索占位} />
      {排序 && <排序按钮 当前={排序} />}
      {分组?.[0] && <分段 {...分组[0]} />}
    </div>
    <div className="toolbar-row">
      {分组?.slice(1).map((g, i) => <分段 key={i} {...g} />)}
      <div className="spacer" />
      {右侧}
      <视图切换 />
      <button className="icon-btn" title="刷新"><图标 名="刷新" 尺寸={15} /></button>
      <button className="icon-btn" title="更多"><图标 名="更多竖" 尺寸={15} /></button>
      {主按钮 && <button className="btn btn-primary"><图标 名={主按钮.图标 || '加号'} 尺寸={15} />{主按钮.标签}</button>}
    </div>
  </div>
}

export interface 列定义 {
  键: string
  标题: string
  排序?: boolean
  宽?: string
  右对齐?: boolean
  渲染?: (行: Record<string, any>) => ReactNode
}

export function 名称单元格({ 图标名, 色调 = 'green', 名称, 副标题, 标签, 标签色 = 'outline' }: {
  图标名: string; 色调?: 色调; 名称: string; 副标题?: string; 标签?: string; 标签色?: 'outline' | 'green' | 'blue' | 'orange' | 'red' | 'gray'
}) {
  return <div className="cell-main">
    <div className={`cell-icon tone-${色调}`}><图标 名={图标名} 尺寸={15} /></div>
    <div className="cell-title">
      <div className="cell-name"><span className="txt">{名称}</span>{标签 && <span className={`chip chip-${标签色}`}>{标签}</span>}</div>
      {副标题 && <div className="cell-sub">{副标题}</div>}
    </div>
  </div>
}

export function 状态文字({ 文本, 色调 = 'green' }: { 文本: string; 色调?: 'green' | 'gray' | 'orange' }) {
  return <span className="status-inline"><span className={`dot ${色调 === 'gray' ? 'gray' : 色调 === 'orange' ? 'orange' : ''}`} />{文本}</span>
}

export function 操作按钮组({ 项 }: { 项: { 图标名: string; 色调: 'green' | 'blue' | 'red' | 'gray'; 标题: string; 点击?: () => void; 禁用?: boolean }[] }) {
  return <div className="row-actions">
    {项.map((b, i) => <button key={i} className={`icon-btn ${b.色调 === 'green' ? 'is-green' : b.色调 === 'red' ? 'is-red' : b.色调 === 'blue' ? 'is-blue' : ''}`} title={b.标题} onClick={e => { e.stopPropagation(); b.点击?.() }} disabled={b.禁用}>
      <图标 名={b.图标名} 尺寸={13} />
    </button>)}
  </div>
}

export function 分页({ 总数, 每页 = 20 }: { 总数: number; 每页?: number }) {
  return <div className="pager">
    <span>共 {总数} 条</span>
    <div className="right">
      <span>每页</span>
      <select defaultValue={每页}>{[10, 20, 50, 100].map(n => <option key={n} value={n}>{n}条</option>)}</select>
      <button className="pagebtn"><图标 名="左箭头" 尺寸={13} /></button>
      <button className="pagebtn current">1</button>
      <button className="pagebtn"><图标 名="右箭头" 尺寸={13} /></button>
    </div>
  </div>
}

export function 空状态({ 图标名 = '扬声器', 标题, 说明, 按钮 }: { 图标名?: string; 标题: string; 说明?: string; 按钮?: string }) {
  return <div className="empty">
    <div className="eti"><图标 名={图标名} 尺寸={30} /></div>
    <h3>{标题}</h3>
    {说明 && <p>{说明}</p>}
    {按钮 && <button className="btn btn-primary"><图标 名="加号" 尺寸={14} />{按钮}</button>}
  </div>
}

export function 详情面板({ 标题, 副标题, 图标名, 图标色调 = 'green', 按钮, 小卡, 信息卡, 关联, 日志, 额外 }: {
  标题: string
  副标题?: string
  图标名?: string
  图标色调?: 色调
  按钮?: { 标签: string; 图标名: string; 样式?: 'soft' | 'blue' | 'warn' | 'danger' | 'plain'; 点击?: () => void }[]
  小卡?: { 标签: string; 值: ReactNode }[]
  信息卡?: { 标题: string; 行: { 键: string; 值: string }[] }[]
  关联?: { 标题: string; 计数: number; 项: { 名称: string; 说明: string }[] }
  日志?: { 标题: string; 行: { 谁: string; 时间: string; 内容: string }[]; 实时?: boolean }
  额外?: ReactNode
}) {
  return <aside className="detail">
    <div className="detail-head">
      {图标名 && <div className={`cell-icon tone-${图标色调}`}><图标 名={图标名} 尺寸={16} /></div>}
      <div>
        <div className="detail-title">{标题}</div>
        {副标题 && <div className="detail-sub">{副标题}</div>}
      </div>
    </div>
    {按钮 && <div className="detail-actions">
      {按钮.map((b, i) => <button key={i} className={`btn ${b.样式 === 'soft' ? 'btn-soft' : b.样式 === 'blue' ? 'btn-blue' : b.样式 === 'warn' ? 'btn-warn' : b.样式 === 'danger' ? 'btn-danger' : ''}`} onClick={b.点击}>
        <图标 名={b.图标名} 尺寸={13} />{b.标签}
      </button>)}
    </div>}
    {小卡 && <div className="mini-grid">
      {小卡.map((c, i) => <div className="mini-card" key={i}><div className="mini-label">{c.标签}</div><div className="mini-value">{c.值}</div></div>)}
    </div>}
    {信息卡?.map((c, i) => <div className="info-card" key={i}>
      <div className="info-card-title">{c.标题}</div>
      {c.行.map((r, n) => <div className="info-row" key={n}><span className="info-k">{r.键}</span><span className="info-v">{r.值}</span></div>)}
    </div>)}
    {关联 && <>
      <div className="relation-head"><span>{关联.标题}</span><span className="relation-count">{关联.计数}</span></div>
      {关联.项.map((r, i) => <div className="relation-item" key={i}>
        <div className="cell-icon tone-green"><图标 名="容器" 尺寸={13} /></div>
        <div><div>{r.名称}</div><div className="cell-sub" style={{ fontFamily: 'inherit' }}>{r.说明}</div></div>
      </div>)}
    </>}
    {日志 && <div className="logs-card">
      <div className="logs-head"><图标 名="日志" 尺寸={13} />{日志.标题}
        {日志.实时 && <span className="logs-live"><span className="dot" />实时</span>}
      </div>
      <div className="logs-body">
        {日志.行.map((l, i) => <div className="l" key={i}><span className="who">{l.谁}</span><span className="when">{l.时间}</span><span className="msg">{l.内容}</span></div>)}
      </div>
    </div>}
    {额外}
  </aside>
}