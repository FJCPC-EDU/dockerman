import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import type { ApiError } from '../api'
import StateBlock, { classifyError } from './StateBlock'
import './data-table.css'

const nameOrder = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

// 窄屏下表格只能横向滚动，信息密度与可读性都下降，因此未显式指定布局时按视口回落到卡片。
const NARROW_QUERY = '(max-width: 700px)'
const WIDTH_STORE = 'dockerman.table-widths'
const NATURAL_STORE = 'dockerman.table-natural'
const MIN_COLUMN = 56
const MAX_COLUMN = 760
// 超过这个宽度的列才会在容器放不下时被压缩，窄列（标签/勾选框）保持内容原宽。
const WIDE_COLUMN = 120

function useNarrowViewport() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(NARROW_QUERY)
      query.addEventListener('change', onChange)
      return () => query.removeEventListener('change', onChange)
    },
    () => window.matchMedia(NARROW_QUERY).matches,
    () => false,
  )
}

function missingSortValue(value: string | number | null | undefined) {
  return value == null || (typeof value === 'number' ? !Number.isFinite(value) : value.trim() === '')
}

function sumWidths(widths: Record<string, number>) {
  return Object.values(widths).reduce((a, b) => a + b, 0)
}

/**
 * 列宽取“这一列最长内容”的自然宽度；总宽超过容器时，从最宽的列开始逐级削，
 * 窄列保持原样（避免标签被截断），最终总和恰好等于容器盒，不产生横向滚动。
 */
function fitToBox(natural: Record<string, number>, available: number, locked: string[] = []): Record<string, number> {
  const widths: Record<string, number> = {}
  for (const [key, value] of Object.entries(natural)) widths[key] = Math.max(MIN_COLUMN, Math.round(value))
  if (!available || available <= 0) return widths
  let excess = sumWidths(widths) - available
  if (excess <= 0) return widths
  // 先按“可压缩量”从宽列里比例回收，窄列（标签、勾选框、操作按钮）保持原样不被截断。
  const heavy = Object.keys(widths).filter((key) => widths[key] > WIDE_COLUMN && !locked.includes(key))
  const capacity = heavy.reduce((a, key) => a + (widths[key] - WIDE_COLUMN), 0)
  if (capacity > 0) {
    const takeTotal = Math.min(excess, capacity)
    for (const key of heavy) widths[key] -= Math.round((takeTotal * (widths[key] - WIDE_COLUMN)) / capacity)
    excess -= takeTotal
  }
  // 仍然放不下时，再按剩余空间比例压到 MIN_COLUMN 为止。
  if (excess > 0) {
    const keys = Object.keys(widths).filter((key) => !locked.includes(key))
    const rest = keys.reduce((a, key) => a + Math.max(0, widths[key] - MIN_COLUMN), 0)
    if (rest > 0) for (const key of keys) widths[key] = Math.max(MIN_COLUMN, widths[key] - Math.round((excess * Math.max(0, widths[key] - MIN_COLUMN)) / rest))
  }
  // 四舍五入的零头从最宽的列里补掉，保证总和不超过容器。
  let diff = sumWidths(widths) - available
  while (diff > 0) {
    const widest = Object.keys(widths).filter((key) => !locked.includes(key)).sort((a, b) => widths[b] - widths[a])[0]
    if (!widest) break
    const take = Math.min(diff, widths[widest] - MIN_COLUMN)
    if (take <= 0) break
    widths[widest] -= take
    diff -= take
  }
  return widths
}
/**
 * 拖动某一列时，其余列按当前宽度比例分摊增减，总和保持不变：
 * 表格永远不会宽出容器，也不会把任何一列压到 MIN_COLUMN 以下。
 */
function redistribute(start: Record<string, number>, key: string, nextA: number): Record<string, number> {
  const others = Object.keys(start).filter((k) => k !== key)
  if (!others.length) return { ...start, [key]: nextA }
  let rest = sumWidths(start) - nextA
  const out: Record<string, number> = {}
  let pool = [...others]
  while (pool.length) {
    const poolTotal = pool.reduce((a, k) => a + start[k], 0)
    const factor = poolTotal > 0 ? rest / poolTotal : 0
    const low = pool.filter((k) => start[k] * factor < MIN_COLUMN)
    if (!low.length) {
      for (const k of pool) out[k] = Math.max(MIN_COLUMN, Math.round(start[k] * factor))
      break
    }
    for (const k of low) { out[k] = MIN_COLUMN; rest -= MIN_COLUMN }
    pool = pool.filter((k) => !low.includes(k))
  }
  const total = Object.values(out).reduce((a, b) => a + b, 0)
  const diff = sumWidths(start) - nextA - total
  if (diff !== 0) {
    const widest = Object.keys(out).sort((a, b) => out[b] - out[a])[0]
    if (widest) out[widest] = Math.max(MIN_COLUMN, out[widest] + diff)
  }
  return { ...out, [key]: nextA }
}
function readWidths(tableKey: string): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(WIDTH_STORE)
    if (!raw) return {}
    const all = JSON.parse(raw) as Record<string, Record<string, number>>
    const entry = all?.[tableKey]
    if (!entry || typeof entry !== 'object') return {}
    const out: Record<string, number> = {}
    for (const [key, value] of Object.entries(entry)) {
      if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.round(Math.min(MAX_COLUMN, Math.max(MIN_COLUMN, value)))
    }
    return out
  } catch { return {} }
}

function readNatural(tableKey: string): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(NATURAL_STORE)
    if (!raw) return {}
    const all = JSON.parse(raw) as Record<string, Record<string, number>>
    return all?.[tableKey] && typeof all[tableKey] === 'object' ? all[tableKey] : {}
  } catch { return {} }
}

function writeNatural(tableKey: string, widths: Record<string, number>) {
  try {
    const raw = window.localStorage.getItem(NATURAL_STORE)
    const all = raw ? JSON.parse(raw) as Record<string, Record<string, number>> : {}
    all[tableKey] = widths
    window.localStorage.setItem(NATURAL_STORE, JSON.stringify(all))
  } catch { /* 无存储时仅在本次会话内生效 */ }
}

function writeWidths(tableKey: string, widths: Record<string, number>) {
  try {
    const raw = window.localStorage.getItem(WIDTH_STORE)
    const all = raw ? JSON.parse(raw) as Record<string, Record<string, number>> : {}
    if (Object.keys(widths).length) all[tableKey] = widths
    else delete all[tableKey]
    window.localStorage.setItem(WIDTH_STORE, JSON.stringify(all))
  } catch { /* 存储配额与隐私模式下退回会话内宽度 */ }
}

export interface Column<T> {
  key: string
  title: string
  render: (row: T) => ReactNode
  sortValue?: (row: T) => string | number | null | undefined
  hideCardLabel?: boolean
}

export interface TableFilter<T> {
  key: string
  label: string
  options: Array<{ value: string; label: string }>
  apply: (row: T, value: string) => boolean
}

interface Props<T> {
  columns: Array<Column<T>>
  rows: T[] | null
  rowKey: (row: T) => string
  loading?: boolean
  error?: ApiError | null
  onRetry?: () => void
  searchText?: (row: T) => string
  searchPlaceholder?: string
  filters?: Array<TableFilter<T>>
  defaultSort?: { key: string; dir: 'asc' | 'desc' }
  defaultRank?: (row: T) => number
  pageSize?: number
  emptyText?: string
  onRowClick?: (row: T) => void
  toolbar?: ReactNode
  caption?: string
  cardFooter?: (row: T) => ReactNode
  /** 省略时宽屏用表格、窄屏（≤700px）回落到卡片。 */
  layout?: 'cards' | 'table'
  /** 列宽拖动结果的持久化键；同一页面有多张表时必须区分。 */
  tableKey?: string
}

export default function DataTable<T>(props: Props<T>) {
  const {
    columns, rows, rowKey, loading, error, onRetry,
    searchText, searchPlaceholder = '搜索…', filters = [],
    defaultSort, defaultRank, pageSize = 20, emptyText, onRowClick, toolbar, caption,
    cardFooter, layout, tableKey,
  } = props
  const narrow = useNarrowViewport()
  const resolvedLayout = layout ?? (narrow ? 'cards' : 'table')
  const [q, setQ] = useState('')
  const [filterValues, setFilterValues] = useState<Record<string, string>>({})
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(defaultSort ?? null)
  const [page, setPage] = useState(0)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)

  const storeKey = useMemo(() => tableKey ?? caption ?? columns.map((c) => c.key).join(','), [tableKey, caption, columns])
  const [widths, setWidths] = useState<Record<string, number>>(() => (typeof window === 'undefined' ? {} : readWidths(storeKey)))
  /** 未手动调宽时按内容自然宽度铺开（超宽则削最宽的列）；有手动宽度时以手动为准。 */
  const [fit, setFit] = useState<Record<string, number> | null>(null)
  const [dragKey, setDragKey] = useState<string | null>(null)
  const drag = useRef<{ key: string; startX: number; start: Record<string, number>; maxA: number } | null>(null)
  // 自适应布局下的“内容原宽”，双击表头分隔线时按它复位该列。
  const natural = useRef<Record<string, number>>(typeof window === 'undefined' ? {} : readNatural(storeKey))
  const tableRef = useRef<HTMLTableElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  // 操作列（按钮组）和勾选框列不参与压缩，否则按钮会被裁掉。
  const locked = useRef<string[]>([])
  locked.current = columns.filter((column) => column.title === '操作').map((column) => column.key)
  const pixelWidths = Object.keys(widths).length > 0
  const fixed = pixelWidths || fit !== null

  useEffect(() => {
    const stored = readWidths(storeKey)
    const measured = readNatural(storeKey)
    natural.current = measured
    setWidths(stored)
    const box = scrollRef.current
    setFit(Object.keys(stored).length || !Object.keys(measured).length || !box ? null : fitToBox(measured, box.clientWidth - 1, locked.current))
  }, [storeKey])

  // 把“每列最长内容”的宽度铺到当前容器里：先量一次 max-content，之后只按容器宽度重新收放。
  useLayoutEffect(() => {
    if (resolvedLayout !== 'table' || pixelWidths) return
    const table = tableRef.current
    const box = scrollRef.current
    if (!table || !box) return
    const available = box.clientWidth - 1
    if (available <= 0) return
    if (Object.keys(natural.current).length) {
      setFit((current) => {
        const next = fitToBox(natural.current, available, locked.current)
        return current && sumWidths(current) === sumWidths(next) ? current : next
      })
      return
    }
    const filler = table.querySelector('col.col-filler') as HTMLTableColElement | null
    const fillerWidth = filler?.style.width ?? ''
    const tableWidth = table.style.width
    table.style.width = 'max-content'
    if (filler) filler.style.width = '0px'
    const headers = Array.from(table.querySelectorAll('thead th'))
    const measured: Record<string, number> = {}
    columns.forEach((column, index) => {
      const node = headers[index]
      const width = node ? node.getBoundingClientRect().width : 0
      if (width > 0) measured[column.key] = Math.round(width)
    })
    table.style.width = tableWidth
    if (filler) filler.style.width = fillerWidth
    if (!Object.keys(measured).length) return
    natural.current = measured
    writeNatural(storeKey, measured)
    setFit(fitToBox(measured, box.clientWidth - 1, locked.current))
  }, [resolvedLayout, pixelWidths, fit, columns, storeKey, rows])

  // 容器变窄时按比例收一下像素宽度，保证始终不产生横向滚动。
  useEffect(() => {
    const box = scrollRef.current
    if (!box || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (drag.current) return
      const available = box.clientWidth - 1
      if (available <= 0) return
      setFit((current) => (current ? fitToBox(natural.current, available, locked.current) : current))
      setWidths((current) => (sumWidths(current) > available ? fitToBox(current, available, locked.current) : current))
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [resolvedLayout, rows !== null])

  useEffect(() => {
    const onMove = (event: globalThis.PointerEvent) => {
      const state = drag.current
      if (!state) return
      const delta = event.clientX - state.startX
      const nextA = Math.round(Math.min(state.maxA, Math.max(MIN_COLUMN, state.start[state.key] + delta)))
      setWidths(redistribute(state.start, state.key, nextA))
    }
    const onUp = () => {
      if (!drag.current) return
      drag.current = null
      setDragKey(null)
      setWidths((current) => { writeWidths(storeKey, current); return current })
    }
    if (!dragKey) return
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [dragKey, storeKey])

  function snapshot(): Record<string, number> | null {
    const table = tableRef.current
    if (!table) return null
    const headers = Array.from(table.querySelectorAll('thead th'))
    const out: Record<string, number> = {}
    columns.forEach((column, index) => {
      const node = headers[index]
      if (node) out[column.key] = Math.round(node.getBoundingClientRect().width)
    })
    return out
  }

  function beginResize(event: PointerEvent<HTMLElement>, key: string) {
    const header = event.currentTarget.parentElement
    const start = snapshot()
    if (!header || !start) return
    event.preventDefault()
    event.stopPropagation()
    if (!Object.keys(natural.current).length) {
      natural.current = { ...start }
      writeNatural(storeKey, start)
    }
    if (start[key] == null) return
    // 取整后的总和可能比容器多 1px，先收一像素，保证不出现横向滚动。
    const available = (scrollRef.current?.clientWidth ?? 0) - 1
    let total = sumWidths(start)
    if (available > 0 && total > available) {
      const ratio = available / total
      for (const colon of Object.keys(start)) start[colon] = Math.max(MIN_COLUMN, Math.round(start[colon] * ratio))
      const fitted = fitToBox(start, available, locked.current)
      for (const colon of Object.keys(start)) start[colon] = fitted[colon]
      total = sumWidths(start)
    }
    setWidths(start)
    drag.current = {
      key,
      startX: event.clientX,
      start,
      maxA: Math.min(MAX_COLUMN, Math.max(MIN_COLUMN, total - MIN_COLUMN * (Object.keys(start).length - 1))),
    }
    setDragKey(key)
  }

  function resetColumn() {
    const measured = natural.current
    if (!Object.keys(measured).length) return
    setWidths({})
    setFit(fitToBox(measured, (scrollRef.current?.clientWidth ?? 0) - 1, locked.current))
    writeWidths(storeKey, {})
  }
  const stateKind = rows === null ? loading ? 'loading' : classifyError(error ?? null) : null
  const data = rows ?? []

  const filtered = useMemo(() => {
    let out = data
    const query = q.trim().toLowerCase()
    if (query && searchText) out = out.filter((r) => searchText(r).toLowerCase().includes(query))
    for (const f of filters) {
      const v = filterValues[f.key]
      if (v) out = out.filter((r) => f.apply(r, v))
    }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key)
      if (col?.sortValue) {
        const sv = col.sortValue
        out = [...out].sort((a, b) => {
          const av = sv(a), bv = sv(b)
          const aMissing = missingSortValue(av), bMissing = missingSortValue(bv)
          if (aMissing || bMissing) return aMissing === bMissing ? 0 : aMissing ? 1 : -1
          const c = typeof av === 'number' && typeof bv === 'number'
            ? av - bv
            : nameOrder.compare(String(av), String(bv))
          return sort.dir === 'asc' ? c : -c
        })
      }
    } else if (defaultRank) {
      out = [...out].sort((a, b) => defaultRank(a) - defaultRank(b))
    }
    return out
  }, [data, q, filterValues, sort, columns, filters, searchText, defaultRank])

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const cur = Math.min(page, pageCount - 1)
  const visible = filtered.slice(cur * pageSize, (cur + 1) * pageSize)
  const sortable = columns.filter((c) => c.sortValue)
  const sortedColumn = sortable.find((c) => c.key === sort?.key)
  const contentColumns = columns.filter((c) => c.title !== '操作')
  const titleColumn = contentColumns.find((c) => c.sortValue) ?? contentColumns[0]
  const fields = contentColumns.filter((c) => c !== titleColumn)
  const actions = columns.filter((c) => c.title === '操作')

  function rowInteraction(row: T) {
    const key = rowKey(row)
    function activate(e: MouseEvent<HTMLElement>) {
      if (e.target instanceof Element && e.target.closest('button, a, input, select, textarea, label, [role="button"]')) return
      e.currentTarget.focus({ preventScroll: true })
      setSelectedKey(key)
      onRowClick?.(row)
    }
    return {
      onClick: activate,
      ...(onRowClick ? {
        tabIndex: 0,
        onKeyDown(e: KeyboardEvent<HTMLElement>) {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            setSelectedKey(key)
            onRowClick(row)
          }
        },
      } : {}),
    }
  }

  function toggleSort(key: string) {
    setSort((s) => s?.key === key
      ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' }
      : { key, dir: 'asc' })
    setPage(0)
  }

  return (
    <div className={`table-wrap list-layout-${resolvedLayout}${dragKey ? ' is-resizing' : ''}`} aria-busy={loading}>
      <div className="table-toolbar">
        {searchText && (
          <input
            type="search"
            className="input table-search"
            placeholder={searchPlaceholder}
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(0) }}
            aria-label={searchPlaceholder}
          />
        )}
        {filters.map((f) => (
          <select
            key={f.key}
            className="input table-filter"
            value={filterValues[f.key] ?? ''}
            onChange={(e) => { setFilterValues((v) => ({ ...v, [f.key]: e.target.value })); setPage(0) }}
            aria-label={f.label}
          >
            <option value="">{f.label}：全部</option>
            {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ))}
        {sortable.length > 0 && (
          <div className="list-sort">
            <label className="list-sort-field">
              <span>排序</span>
              <select
                className="input"
                aria-label="排序字段"
                value={sortedColumn?.key ?? ''}
                onChange={(e) => { setSort(e.target.value ? { key: e.target.value, dir: sort?.dir ?? 'asc' } : null); setPage(0) }}
              >
                <option value="">{defaultRank ? '默认排序' : '原始顺序'}</option>
                {sortable.map((c) => <option key={c.key} value={c.key}>{c.title}</option>)}
              </select>
            </label>
            <select
              className="input list-sort-direction"
              aria-label="排序方向"
              disabled={!sortedColumn}
              value={sort?.dir ?? 'asc'}
              onChange={(e) => { if (sort) setSort({ ...sort, dir: e.target.value === 'desc' ? 'desc' : 'asc' }); setPage(0) }}
            >
              <option value="asc">升序 ↑</option>
              <option value="desc">降序 ↓</option>
            </select>
            <button type="button" className="btn btn-secondary btn-sm" disabled={!sort} onClick={() => { setSort(null); setPage(0) }}>{defaultRank ? '默认排序' : '原始顺序'}</button>
          </div>
        )}
        {toolbar}
        <span className="table-count" role="status">{loading && rows !== null ? '正在刷新 · ' : ''}共 {filtered.length} 条 · {sortedColumn ? `${sortedColumn.title} ${sort?.dir === 'desc' ? '降序' : '升序'}` : defaultRank ? '默认排序' : '原始顺序'}</span>
      </div>
      {error && rows !== null && <div className="callout callout-warn table-error" role="status">本次刷新未成功，保留上次成功的数据：{error.message}{onRetry && <button type="button" className="link-btn" onClick={onRetry}>重试</button>}</div>}

      {stateKind ? (
        <StateBlock kind={stateKind} message={error?.message} onRetry={onRetry} />
      ) : filtered.length === 0 ? (
        <StateBlock kind="empty" message={emptyText} />
      ) : (
        <>
          {resolvedLayout === 'cards' ? (
            <div className="data-cards" role="region" aria-label={caption ?? '资源列表'}>
              {caption && <p className="data-cards-caption">{caption}</p>}
              {visible.map((row) => {
                const extraFooter = cardFooter?.(row)
                const titleValue = titleColumn?.sortValue?.(row)
                const key = rowKey(row)
                return (
                  <article key={key} data-row-key={key} className={`data-card${onRowClick ? ' row-clickable' : ''}${selectedKey === key ? ' row-selected' : ''}`} tabIndex={onRowClick ? -1 : undefined} aria-selected={selectedKey === key || undefined} onClick={rowInteraction(row).onClick}>
                    {titleColumn && (
                      <header className="data-card-header">
                        {!titleColumn.hideCardLabel && <span className="data-card-label">{titleColumn.title}</span>}
                        <div className="data-card-title" role="heading" aria-level={3} aria-label={typeof titleValue === 'string' && titleValue.trim() ? titleValue : undefined}>{titleColumn.render(row)}</div>
                      </header>
                    )}
                    {fields.length > 0 && (
                      <dl className="data-card-fields">
                        {fields.map((c) => <div className="data-card-field" key={c.key}><dt>{c.title}</dt><dd>{c.render(row)}</dd></div>)}
                      </dl>
                    )}
                    {(actions.length > 0 || extraFooter != null) && (
                      <footer className="data-card-footer">
                        {actions.map((c) => <div className="data-card-actions" key={c.key} aria-label={c.title}>{c.render(row)}</div>)}
                        {extraFooter != null && <div className="data-card-extra">{extraFooter}</div>}
                      </footer>
                    )}
                  </article>
                )
              })}
            </div>
          ) : (
            <div className="table-scroll" ref={scrollRef} tabIndex={0} role="region" aria-label={caption ?? '数据表格'}>
              <table ref={tableRef} className={`data-table${fixed ? ' has-col-widths' : ''}`}>
                {caption && <caption>{caption}</caption>}
                <colgroup>
                  {columns.map((c) => {
                    const width = widths[c.key] ?? fit?.[c.key]
                    return <col key={c.key} style={width ? { width: `${width}px` } : undefined} />
                  })}
                  <col className="col-filler" style={fixed ? undefined : { width: '100%' }} />
                </colgroup>
                <thead>
                  <tr>
                    {columns.map((c) => (
                      <th key={c.key} scope="col" aria-sort={c.sortValue ? sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none' : undefined}>
                        {c.sortValue ? (
                          <button
                            type="button"
                            className="th-sort"
                            onClick={() => toggleSort(c.key)}
                            aria-label={`按${c.title}排序`}
                          >
                            {c.title}{sort?.key === c.key && <span aria-hidden="true">{sort.dir === 'asc' ? ' ▲' : ' ▼'}</span>}
                          </button>
                        ) : c.title}
                        <span
                          className="col-resize"
                          role="separator"
                          aria-orientation="vertical"
                          aria-label={`调整「${c.title}」列宽`}
                          title="拖动调整列宽（从其余列按比例借宽，不会撑出容器），双击恢复默认"
                          onPointerDown={(e) => beginResize(e, c.key)}
                          onDoubleClick={(e) => { e.preventDefault(); e.stopPropagation(); resetColumn() }}
                        />
                      </th>
                    ))}
                    <th className="col-filler" aria-hidden="true" />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => {
                    const key = rowKey(row)
                    const selected = selectedKey === key
                    return (
                      <tr
                        key={key}
                        data-row-key={key}
                        className={`${onRowClick ? 'row-clickable' : ''}${selected ? ' row-selected' : ''}`.trim() || undefined}
                        aria-selected={onRowClick ? selected : undefined}
                        {...rowInteraction(row)}
                      >
                        {columns.map((c) => <td key={c.key}>{c.render(row)}</td>)}
                        <td className="col-filler" aria-hidden="true" />
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {pageCount > 1 && (
            <div className="pager">
              <button type="button" className="btn btn-secondary btn-sm" disabled={cur === 0} onClick={() => setPage(cur - 1)}>上一页</button>
              <span>第 {cur + 1} / {pageCount} 页</span>
              <button type="button" className="btn btn-secondary btn-sm" disabled={cur >= pageCount - 1} onClick={() => setPage(cur + 1)}>下一页</button>
            </div>
          )}
        </>
      )}
    </div>
  )
}