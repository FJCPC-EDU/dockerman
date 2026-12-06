import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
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
  } catch { /* 无存储时仅在本次拖动会话内生效 */ }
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
  const [dragKey, setDragKey] = useState<string | null>(null)
  const drag = useRef<{ key: string; startX: number; startW: number } | null>(null)
  // 自适应布局下的“内容原宽”，双击表头分隔线时按它复位该列。
  const natural = useRef<Record<string, number>>(typeof window === 'undefined' ? {} : readNatural(storeKey))
  const tableRef = useRef<HTMLTableElement | null>(null)
  const hasWidths = Object.keys(widths).length > 0

  useEffect(() => {
    setWidths(readWidths(storeKey))
    natural.current = readNatural(storeKey)
  }, [storeKey])

  useEffect(() => {
    const onMove = (event: globalThis.PointerEvent) => {
      const d = drag.current
      if (!d) return
      const next = Math.round(Math.min(MAX_COLUMN, Math.max(MIN_COLUMN, d.startW + (event.clientX - d.startX))))
      setWidths((w) => ({ ...w, [d.key]: next }))
    }
    const onUp = () => {
      if (!drag.current) return
      drag.current = null
      setDragKey(null)
      setWidths((w) => { writeWidths(storeKey, w); return w })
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

  function beginResize(event: PointerEvent<HTMLElement>, key: string) {
    const th = event.currentTarget.parentElement
    const table = tableRef.current
    if (!th || !table) return
    event.preventDefault()
    event.stopPropagation()
    const snapshot: Record<string, number> = {}
    const headers = Array.from(table.querySelectorAll('thead th'))
    columns.forEach((c, index) => {
      const node = headers[index]
      if (node && !node.classList.contains('col-filler')) snapshot[c.key] = Math.round(node.getBoundingClientRect().width)
    })
    if (!Object.keys(natural.current).length) {
      natural.current = { ...snapshot }
      writeNatural(storeKey, snapshot)
    }
    setWidths(snapshot)
    drag.current = { key, startX: event.clientX, startW: snapshot[key] ?? MIN_COLUMN }
    setDragKey(key)
  }

  function resetColumn(key: string) {
    const original = natural.current[key]
    setWidths((w) => {
      const next = { ...w }
      if (original) next[key] = original
      else delete next[key]
      writeWidths(storeKey, next)
      return next
    })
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
            <div className="table-scroll" tabIndex={0} role="region" aria-label={caption ?? '数据表格，可横向滚动'}>
              <table ref={tableRef} className={`data-table${hasWidths ? ' has-col-widths' : ''}`}>
                {caption && <caption>{caption}</caption>}
                <colgroup>
                  {columns.map((c) => <col key={c.key} style={widths[c.key] ? { width: `${widths[c.key]}px` } : undefined} />)}
                  <col className="col-filler" style={hasWidths ? undefined : { width: '100%' }} />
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
                          title="拖动调整列宽，双击恢复自动"
                          onPointerDown={(e) => beginResize(e, c.key)}
                          onDoubleClick={(e) => { e.preventDefault(); e.stopPropagation(); resetColumn(c.key) }}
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