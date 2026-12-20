import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react'
import { ApiError } from './api'

export type Tone = 'error' | 'warning' | 'info' | 'success'
type NoticeListener = (message: string, tone: Tone) => void
const noticeListeners = new Set<NoticeListener>()
export function subscribeNotice(l: NoticeListener): () => void {
  noticeListeners.add(l)
  return () => { noticeListeners.delete(l) }
}
export function notify(message: string, tone: Tone = 'info'): void {
  noticeListeners.forEach((l) => l(message, tone))
}

export interface LoadState<T> {
  data: T | null
  error: ApiError | null
  loading: boolean
  reload: () => void
  setData: (d: T | null) => void
}

export function useLoad<T>(loader: () => Promise<T>, deps: DependencyList = []): LoadState<T> {
  const ref = useRef(loader)
  ref.current = loader
  const [tick, setTick] = useState(0)
  const [data, setLoadedData] = useState<T | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [loading, setLoading] = useState(true)
  const requestId = useRef(0)
  const reload = useCallback(() => { requestId.current += 1; setLoading(true); setTick((t) => t + 1) }, [])
  const setData = useCallback((d: T | null) => {
    requestId.current += 1
    setLoadedData(d); setError(null); setLoading(false)
  }, [])
  useEffect(() => {
    const id = ++requestId.current
    setLoading(true)
    Promise.resolve().then(() => ref.current())
      .then((d) => { if (id === requestId.current) { setLoadedData(d); setError(null); setLoading(false) } })
      .catch((e: unknown) => {
        if (id === requestId.current) {
          setError(e instanceof ApiError ? e : new ApiError(0, e instanceof Error ? e.message : String(e)))
          setLoading(false)
        }
      })
    return () => { requestId.current += 1 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  return { data, error, loading, reload, setData }
}

export function useInterval(cb: () => void, ms: number | null): void {
  const ref = useRef(cb)
  ref.current = cb
  useEffect(() => {
    if (ms === null) return
    const id = window.setInterval(() => ref.current(), ms)
    return () => window.clearInterval(id)
  }, [ms])
}

export function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '未知'
  if (n < 0) return '未知'
  const mb = n / (1024 * 1024)
  return mb < 0.01 ? '0 MB' : `约 ${mb.toFixed(2)} MB ≈ ${(mb / 1024).toFixed(2)} GB`
}

/** 内存只显示使用量：1 GiB 以下用 MB，以上用 GB；固定两位小数，不含空格与换行。 */
export function fmtMemBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n) || n < 0) return '未知'
  // 先按两位小数取整再选单位，避免 1023.999 MB 被显示成“1024.00MB”。
  const mb = Math.round((n / 1024 ** 2) * 100) / 100
  return mb < 1024 ? `${mb.toFixed(2)}MB` : `${(mb / 1024).toFixed(2)}GB`
}

export function fmtNum(n: number | null | undefined): string {
  return n === null || n === undefined || !Number.isFinite(n) ? '未知' : String(n)
}

export function fmtTime(unix: number | null | undefined, timeZone?: string): string {
  if (unix === null || unix === undefined || !Number.isFinite(unix) || unix <= 0) return '—'
  const d = new Date(unix * 1000)
  if (!Number.isFinite(d.getTime())) return '—'
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat('sv-SE', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      }).format(d)
    } catch { return `时区无效（${timeZone}）` }
  }
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

export function fmtPercent(n: number | null | undefined, digits = 1): string {
  return n === null || n === undefined || !Number.isFinite(n) || n < 0 ? '未知' : `${n.toFixed(digits)}%`
}

export function fmtClock(unix: number | null | undefined): string {
  if (unix === null || unix === undefined || !Number.isFinite(unix) || unix <= 0) return '—'
  const d = new Date(unix * 1000)
  const p = (x: number) => String(x).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

export function fmtDuration(started: number | null, finished: number | null): string {
  if (!started || !finished || finished < started) return '—'
  const s = finished - started
  if (s < 60) return `${s} 秒`
  if (s < 3600) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`
  return `${Math.floor(s / 3600)} 时 ${Math.floor((s % 3600) / 60)} 分`
}

export function shortId(id: string, n = 12): string {
  return id.length > n ? `${id.slice(0, n)}…` : id
}

// 镜像引用可能带摘要（repo@sha256:…）；列里只显示「源 + 版本」，完整引用留给 title 与复制。
export function shortImage(ref: string): string {
  const value = (ref || '').trim()
  if (!value) return ''
  const repo = value.includes('@') ? value.split('@')[0] : value
  // 只有镜像摘要（没有仓库名）时退化成短摘要，避免整条 sha256 占满一列。
  if (!repo.includes('/') && /^sha256:[0-9a-f]{16,}$/i.test(repo)) return `${repo.slice(0, 7)}${repo.slice(7, 19)}…`
  const last = repo.slice(repo.lastIndexOf('/') + 1)
  return last.includes(':') ? repo : `${repo}:latest`
}

export function jsonText(v: unknown): string {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'string') return v || '—'
  try { return JSON.stringify(v, null, 2) } catch { return String(v) }
}

export function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? v as Record<string, unknown>
    : {}
}
