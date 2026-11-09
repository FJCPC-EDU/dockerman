import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { 图标 } from './icons'
import { 统计行, 搜索框, 排序按钮, 分段, 视图切换, 空状态 } from './ui'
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
  筛选在第二行?: boolean
  /** 排序下拉的选项;不传则用「默认排序」占位 */
  排序选项?: string[]
  /** 筛选标签按哪个字段生效(默认按「状态」列) */
  筛选字段?: string
  列: { 键: string; 标题: string; 排序?: boolean; 宽?: string; 渲染: (行: any, i: number) => ReactNode }[]
  行: any[]
  详情?: (行: any) => ReactNode
  空文本?: string
  空说明?: string
  空按钮?: string
  on主按钮?: () => void
  /** 刷新按钮的回调;不传则清空搜索条件 */
  on刷新?: () => void
  /** 是否显示多选列(批量操作) */
  可多选?: boolean
  /** 勾选后出现在工具栏的批量操作 */
  批量操作?: { 标签: string; 图标?: string; 危险?: boolean; 执行: (选中行: any[]) => void }[]
}

const 每页选项 = [10, 20, 50, 100]

// 从「40.1 MB」「1.2 GB」「2026-11-08」这类文本里取出可比较的数值;带单位时统一到 KB。
function 取数值(v: unknown): number {
  if (typeof v === 'number') return v
  const s = String(v ?? '').trim()
  if (!s) return NaN
  const m = s.replace(/,/g, '').match(/-?\d+(\.\d+)?/)
  if (!m) return NaN
  const n = parseFloat(m[0])
  if (/\bGB\b/i.test(s)) return n * 1024 * 1024
  if (/\bMB\b/i.test(s)) return n * 1024
  if (/\bKB\b/i.test(s)) return n
  return n
}

export function 资源页({ 配置, 选中: 外部选中, on选中 }: { 配置: 资源页配置; 选中?: number; on选中?: (i: number) => void }) {
  const [内部选中, 设内部选中] = useState(0)
  const [勾选, 设勾选] = useState<Set<number>>(new Set())
  const [搜索, 设搜索] = useState('')
  const [筛选, 设筛选] = useState<string>('全部')
  const [排序, 设排序] = useState<string>(配置.排序选项?.[0] ?? '默认排序')
  const [页, 设页] = useState(1)
  const [每页, 设每页] = useState(20)

  const 筛选字段 = 配置.筛选字段 ?? '状态'

  // 先按搜索关键字过滤所有单元格文本,再按筛选标签匹配状态字段
  const 已过滤 = useMemo(() => {
    const 关键词 = 搜索.trim().toLowerCase()
    let 结果 = 配置.行.filter(行 => {
      if (筛选 !== '全部') {
        const 值 = String(行[筛选字段] ?? '')
        if (筛选 === '已使用' || 筛选 === '运行中') { if (!/运行|使用中/.test(值)) return false }
        else if (筛选 === '未使用') { if (!/未使用/.test(值)) return false }
        else if (筛选 === '已停止' || 筛选 === '未运行') { if (!/停止|未部署|未运行/.test(值)) return false }
        else if (筛选 === '其它' || 筛选 === '部分运行') { if (!/部分/.test(值)) return false }
        else if (筛选 === '可更新') { if (!/可更新/.test(值)) return false }
        else if (筛选 === '不可更新') { if (/可更新/.test(值)) return false }
      }
      if (!关键词) return true
      return 配置.列.some(c => String(行[c.键] ?? '').toLowerCase().includes(关键词))
    })
    // 排序:按「按 XXX」里的字段名匹配列标题
    const 排序键 = 排序.replace(/^按/, '')
    const 列 = 配置.列.find(c => c.标题 === 排序键 || c.键 === 排序键)
    if (列) {
      结果 = [...结果].sort((a, b) => {
        const av = a[列.键], bv = b[列.键]
        const an = 取数值(av), bn = 取数值(bv)
        if (!Number.isNaN(an) && !Number.isNaN(bn)) return an - bn
        return String(av ?? '').localeCompare(String(bv ?? ''), 'zh-CN')
      })
    }
    return 结果
  }, [配置.行, 配置.列, 搜索, 筛选, 排序, 筛选字段])

  const 总页 = Math.max(1, Math.ceil(已过滤.length / 每页))
  const 当前页 = Math.min(页, 总页)
  const 分页后 = 已过滤.slice((当前页 - 1) * 每页, 当前页 * 每页)

  const 选中 = 外部选中 ?? 内部选中
  const 设选中 = (i: number) => { 设内部选中(i); on选中?.(i) }
  const 行数 = 分页后.length

  // 分组:第一组是页面级视图切换(不参与筛选),其余组是筛选标签
  const 筛选组 = 配置.分组 ?? []
  const 当前筛选组 = 筛选组.find(g => g.项.some(t => t.标签 === 筛选))

  const toolbar = 配置.单行工具栏 ? <div className="toolbar-row">
    <搜索框 占位={配置.搜索占位} 值={搜索} 变更={v => { 设搜索(v); 设页(1) }} />
    <排序按钮 当前={排序} 选项={配置.排序选项} 变更={v => 设排序(v)} />
    {筛选组.map((g, i) => <分段 key={i} 项={g.项} 当前={i === 0 && 筛选组.length > 1 ? g.当前 : (i === 0 && 筛选组.length === 1 ? 筛选 : g.当前)}
      变更={v => { if (i > 0 || 筛选组.length === 1) { 设筛选(v); 设页(1) } }} />)}
    <div className="spacer" />
    {配置.右侧}
    {配置.右侧上}
    <视图切换 />
    <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 设筛选('全部'); 设页(1); 配置.on刷新?.() }}><图标 名="刷新" 尺寸={15} /></button>
    <button className="icon-btn" title="更多"><图标 名="更多竖" 尺寸={15} /></button>
    {配置.主按钮 && <button className="btn btn-primary" onClick={配置.主按钮.点击}><图标 名={配置.主按钮.图标 || '加号'} 尺寸={15} />{配置.主按钮.标签}</button>}
  </div> : 配置.筛选在第二行 ? <>
    <div className="toolbar-row">
      <搜索框 占位={配置.搜索占位} 值={搜索} 变更={v => { 设搜索(v); 设页(1) }} />
      <排序按钮 当前={排序} 选项={配置.排序选项} 变更={v => 设排序(v)} />
      {筛选组[0] && <分段 {...筛选组[0]} />}
      <div className="spacer" />
      {配置.右侧上}
      <视图切换 />
      <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 设筛选('全部'); 设页(1); 配置.on刷新?.() }}><图标 名="刷新" 尺寸={15} /></button>
      <button className="icon-btn" title="更多"><图标 名="更多竖" 尺寸={15} /></button>
      {配置.主按钮 && <button className="btn btn-primary" onClick={配置.主按钮.点击}><图标 名={配置.主按钮.图标 || '加号'} 尺寸={15} />{配置.主按钮.标签}</button>}
    </div>
    <div className="toolbar-row">
      {筛选组.slice(1).map((g, i) => <分段 key={i} {...g} />)}
      <div className="spacer" />
      {配置.右侧}
    </div>
  </> : <>
    <div className="toolbar-row">
      <搜索框 占位={配置.搜索占位} 值={搜索} 变更={v => { 设搜索(v); 设页(1) }} />
      <排序按钮 当前={排序} 选项={配置.排序选项} 变更={v => 设排序(v)} />
      {筛选组[0] && <分段 {...筛选组[0]} />}
      {配置.右侧上 && <><div className="spacer" />{配置.右侧上}</>}
    </div>
    <div className="toolbar-row">
      {筛选组.slice(1).map((g, i) => <分段 key={i} {...g} />)}
      <div className="spacer" />
      {配置.右侧}
      <视图切换 />
      <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 设筛选('全部'); 设页(1); 配置.on刷新?.() }}><图标 名="刷新" 尺寸={15} /></button>
      <button className="icon-btn" title="更多"><图标 名="更多竖" 尺寸={15} /></button>
      {配置.主按钮 && <button className="btn btn-primary" onClick={配置.主按钮.点击}><图标 名={配置.主按钮.图标 || '加号'} 尺寸={15} />{配置.主按钮.标签}</button>}
    </div>
  </>

  const 选中行 = 分页后[选中]

  return <div className="page">
    <统计行 项={配置.统计} 列数={配置.统计列数 ?? 4} />
    <div className="toolbar">{toolbar}</div>
    {配置.可多选 && 勾选.size > 0 && <div className="toolbar">
      <div className="toolbar-row">
        <span className="chip chip-green">已选 {勾选.size} 项</span>
        <button className="btn" onClick={() => 设勾选(new Set())}>清空选择</button>
        <div className="spacer" />
        {(配置.批量操作 ?? []).map(b => <button key={b.标签}
          className={`btn ${b.危险 ? 'btn-danger' : 'btn-primary'}`}
          onClick={() => b.执行([...勾选].map(k => 已过滤[k]).filter(Boolean))}>
          <图标 名={b.图标 || '删除'} 尺寸={14} />{b.标签}
        </button>)}
      </div>
    </div>}
    <div className={配置.详情 && 行数 > 0 ? 'split' : 'split full'}>
      <div className="table-panel">
        <div className="table-scroll">
          <table className="data">
            <thead><tr>
              <th className="col-check"><input type="checkbox" aria-label="全选"
                checked={!!配置.可多选 && 分页后.length > 0 && 分页后.every(r => 勾选.has(已过滤.indexOf(r)))}
                onChange={e => {
                  if (!配置.可多选) return
                  const 本页 = 分页后.map(r => 已过滤.indexOf(r))
                  设勾选(e.target.checked
                    ? new Set<number>([...勾选, ...本页])
                    : new Set<number>([...勾选].filter(k => !本页.includes(k))))
                }} /></th>
              {配置.列.map(c => <th key={c.键} style={c.宽 ? { width: c.宽 } : undefined}>{c.标题}{c.排序 && <span className="sort"><图标 名="排序" 尺寸={11} /></span>}</th>)}
            </tr></thead>
            <tbody>
              {行数 === 0 ? <tr><td colSpan={配置.列.length + 1} style={{ padding: 0 }}>
                <空状态 图标名="扬声器" 标题={搜索 || 筛选 !== '全部' ? '没有匹配的结果' : (配置.空文本 || '暂无数据')}
                  说明={搜索 || 筛选 !== '全部' ? '试试调整搜索关键字或筛选条件' : 配置.空说明}
                  按钮={搜索 || 筛选 !== '全部' ? undefined : 配置.空按钮} />
              </td></tr>
                : 分页后.map((行, i) => <tr key={i} className={i === 选中 ? 'selected' : ''} onClick={() => 设选中(i)}>
                  <td className="col-check cell-check"><input type="checkbox" aria-label="选择"
                    checked={勾选.has(已过滤.indexOf(行))}
                    onClick={e => e.stopPropagation()}
                    onChange={e => {
                      const k = 已过滤.indexOf(行)
                      const 新 = new Set<number>(勾选)
                      if (e.target.checked) 新.add(k); else 新.delete(k)
                      设勾选(新)
                    }} /></td>
                  {配置.列.map(c => <td key={c.键} style={c.宽 ? { width: c.宽 } : undefined}>{c.渲染(行, i)}</td>)}
                </tr>)}
            </tbody>
          </table>
        </div>
        <div className="pager">
          <span>共 {已过滤.length} 条{(搜索 || 筛选 !== '全部') && ` / 全部 ${配置.行.length} 条`}</span>
          <div className="right">
            <span>每页</span>
            <select value={每页} onChange={e => { 设每页(Number(e.target.value)); 设页(1) }}>
              {每页选项.map(n => <option key={n} value={n}>{n}条</option>)}
            </select>
            <button className="pagebtn" disabled={当前页 <= 1} onClick={() => 设页(当前页 - 1)}><图标 名="左箭头" 尺寸={13} /></button>
            {Array.from({ length: Math.min(5, 总页) }, (_, k) => {
              const 起 = Math.max(1, Math.min(当前页 - 2, 总页 - 4))
              const n = 起 + k
              return n <= 总页 ? <button key={n} className={`pagebtn ${n === 当前页 ? 'current' : ''}`} onClick={() => 设页(n)}>{n}</button> : null
            })}
            <button className="pagebtn" disabled={当前页 >= 总页} onClick={() => 设页(当前页 + 1)}><图标 名="右箭头" 尺寸={13} /></button>
          </div>
        </div>
      </div>
      {配置.详情 && 行数 > 0 && 选中行 && 配置.详情(选中行)}
    </div>
    {当前筛选组 && null}
  </div>
}