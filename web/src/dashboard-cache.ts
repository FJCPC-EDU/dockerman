import type { DashboardData } from './api'

export type DashboardSnapshot = DashboardData

const PREFIX = 'dockerman.dashboard.v1:'
export const DASHBOARD_CACHE_MAX_AGE = 5 * 60 * 1000
const MAX_BYTES = 256 * 1024
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
const nullable = (v: unknown) => v === null || number(v)
const strings = (v: Record<string, unknown>, keys: string[]) => keys.every((k) => typeof v[k] === 'string')
const numbers = (v: Record<string, unknown>, keys: string[]) => keys.every((k) => nullable(v[k]))
const rows = (v: unknown, valid: (r: Record<string, unknown>) => boolean) => Array.isArray(v) && v.every((r) => record(r) && valid(r))

export function isDashboardSnapshot(v: unknown): v is DashboardSnapshot {
  if (!record(v) || !number(v.generated_at) || v.generated_at === 0) return false
  if (!record(v.docker) || typeof v.docker.connected !== 'boolean' || !strings(v.docker, ['version', 'api_version', 'host', 'os', 'arch', 'error'])) return false
  if (!record(v.containers) || !numbers(v.containers, ['total', 'running', 'stopped', 'paused', 'abnormal']) || !numbers(v, ['images', 'volumes', 'projects'])) return false
  if (!record(v.stats) || typeof v.stats.available !== 'boolean' || typeof v.stats.scope !== 'string' || !numbers(v.stats, ['cpu_percent', 'mem_bytes', 'mem_limit', 'net_rx', 'net_tx', 'io_read', 'io_write'])) return false
  if (!['host_cpu_percent', 'host_mem_percent', 'cpu_cores_used', 'host_cpus', 'host_mem_bytes'].every((k) => v.stats && record(v.stats) && (v.stats[k] === undefined || nullable(v.stats[k])))) return false
  if (!record(v.disk) || typeof v.disk.available !== 'boolean' || typeof v.disk.note !== 'string' || !numbers(v.disk, ['images_bytes', 'containers_bytes', 'volumes_bytes', 'build_cache_bytes', 'reclaimable_bytes'])) return false
  if (!rows(v.samples, (r) => number(r.at) && numbers(r, ['running', 'cpu', 'mem', 'net_rx', 'net_tx', 'io_r', 'io_w']))) return false
  if (!rows(v.recent_ops, (r) => number(r.at) && strings(r, ['actor', 'action', 'target', 'result'])) || !rows(v.events, (r) => number(r.time) && strings(r, ['type', 'action', 'name']))) return false
  const run = (r: Record<string, unknown>) => number(r.id) && number(r.started) && nullable(r.finished) && strings(r, ['kind', 'target', 'status', 'error'])
  if (!rows(v.recent_runs, run) || !rows(v.failed_runs, run)) return false
  return (v.refreshing === undefined || typeof v.refreshing === 'boolean') && (v.cached === undefined || typeof v.cached === 'boolean')
    && (v.cache_age_seconds === undefined || number(v.cache_age_seconds)) && (v.refresh_error === undefined || typeof v.refresh_error === 'string')
}

function storage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.sessionStorage } catch { return null }
}
function originPrefix(): string { return `${PREFIX}${encodeURIComponent(window.location.origin)}:` }
function key(cacheKey: string): string { return `${originPrefix()}${encodeURIComponent(cacheKey)}` }
function recent(data: DashboardSnapshot, now: number): boolean {
  const age = now - data.generated_at * 1000
  return age >= -30000 && age <= DASHBOARD_CACHE_MAX_AGE
}

export function readDashboardCache(cacheKey: string): DashboardSnapshot | null {
  const store = storage()
  if (!store || !cacheKey) return null
  try {
    const raw = store.getItem(key(cacheKey))
    if (!raw) return null
    if (raw.length > MAX_BYTES) throw new Error('oversize')
    const parsed: unknown = JSON.parse(raw)
    const now = Date.now()
    if (!record(parsed) || !number(parsed.saved_at) || parsed.saved_at > now + 30000 || now - parsed.saved_at > DASHBOARD_CACHE_MAX_AGE
      || !isDashboardSnapshot(parsed.data) || !recent(parsed.data, now)) throw new Error('expired or invalid')
    return parsed.data
  } catch {
    try { store.removeItem(key(cacheKey)) } catch { /* Storage may be disabled. */ }
    return null
  }
}

export function writeDashboardCache(cacheKey: string, data: DashboardSnapshot): void {
  const store = storage(), now = Date.now()
  if (!store || !cacheKey || !isDashboardSnapshot(data) || !recent(data, now)) return
  try {
    // Keep only displayed run fields; large execution logs do not belong in browser storage.
    const compact = { ...data, recent_runs: data.recent_runs.map((r) => ({ ...r, log: '' })), failed_runs: data.failed_runs.map((r) => ({ ...r, log: '' })) }
    const raw = JSON.stringify({ saved_at: now, data: compact })
    if (raw.length <= MAX_BYTES) store.setItem(key(cacheKey), raw)
  } catch { /* A quota or privacy setting must not interrupt the live dashboard. */ }
}

export function clearDashboardCache(cacheKey?: string): void {
  const store = storage()
  if (!store) return
  try {
    if (cacheKey !== undefined) { store.removeItem(key(cacheKey)); return }
    const keys = Array.from({ length: store.length }, (_, n) => store.key(n))
    keys.forEach((k) => { if (k?.startsWith(originPrefix())) store.removeItem(k) })
  } catch { /* Cache cleanup is best effort when storage is disabled. */ }
}
