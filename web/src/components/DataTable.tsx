import { useMemo, useState, type ReactNode } from 'react'
import type { ApiError } from '../api'
import StateBlock, { classifyError } from './StateBlock'

export interface Column<T> {
  key: string
  title: string
  render: (row: T) => ReactNode
  sortValue?: (row: T) => string | number
  width?: string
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
  pageSize?: number
  emptyText?: string
  onRowClick?: (row: T) => void
  toolbar?: ReactNode
  caption?: string
}

export default function DataTable<T>(props: Props<T>) {
  const {
    columns, rows, rowKey, loading, error, onRetry,
    searchText, searchPlaceholder = '搜索…', filters = [],
    defaultSort, pageSize = 20, emptyText, onRowClick, toolbar, caption,
  } = props
  const [q, setQ] = useState('')
  const [filterValues, setFilterValues] = useState<Record<string, string>>({})
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(defaultSort ?? null)
  const [page, setPage] = useState(0)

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
          const c = typeof av === 'number' && typeof bv === 'number'
            ? av - bv
            : String(av).localeCompare(String(bv), 'zh-CN')
          return sort.dir === 'asc' ? c : -c
        })
      }
    }
    return out
  }, [data, q, filterValues, sort, columns, filters, searchText])

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const cur = Math.min(page, pageCount - 1)
  const visible = filtered.slice(cur * pageSize, (cur + 1) * pageSize)

  function toggleSort(key: string) {
    setSort((s) => s?.key === key
      ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' }
      : { key, dir: 'asc' })
    setPage(0)
  }

  return (
    <div className="table-wrap" aria-busy={loading}>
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
        {toolbar}
        <span className="table-count" role="status">{loading && rows !== null ? '正在刷新 · ' : ''}共 {filtered.length} 条</span>
      </div>
      {error && rows !== null && <div className="callout callout-warn table-error" role="status">本次刷新未成功，保留上次成功的数据：{error.message}{onRetry && <button type="button" className="link-btn" onClick={onRetry}>重试</button>}</div>}

      {stateKind ? (
        <StateBlock kind={stateKind} message={error?.message} onRetry={onRetry} />
      ) : filtered.length === 0 ? (
        <StateBlock kind="empty" message={emptyText} />
      ) : (
        <>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={caption ?? '数据表格，可横向滚动'}>
            <table className="data-table">
              {caption && <caption>{caption}</caption>}
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c.key} scope="col" aria-sort={c.sortValue ? sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none' : undefined} style={c.width ? { width: c.width } : undefined}>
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
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr
                    key={rowKey(row)}
                    className={onRowClick ? 'row-clickable' : undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    onClick={onRowClick ? (e) => { if (!(e.target instanceof Element && e.target.closest('button, a, input, select, textarea, label'))) { e.currentTarget.focus({ preventScroll: true }); onRowClick(row) } } : undefined}
                    onKeyDown={onRowClick ? (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onRowClick(row) } } : undefined}
                  >
                    {columns.map((c) => <td key={c.key}>{c.render(row)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
