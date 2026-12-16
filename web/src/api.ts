import { clearDashboardCache } from './dashboard-cache'

// 统一 API 封装与响应类型（严格按 API.md）
export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message)
    this.name = 'ApiError'
  }
}

export interface ApiHooks {
  onUnauthorized?: () => void
  onNotice?: (message: string, tone: 'error' | 'warning' | 'info') => void
}
let hooks: ApiHooks = {}
export function configureApi(h: ApiHooks) {
  hooks = h
}

let csrfToken = ''
export function setCsrf(token: string) {
  csrfToken = token || ''
}
export function getCsrf() {
  return csrfToken
}

export function seg(s: string | number): string {
  return encodeURIComponent(String(s))
}
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== '') p.set(k, String(v))
  }
  const s = p.toString()
  return s ? `?${s}` : ''
}

type Payload = { error?: string; code?: string } & Record<string, unknown>

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken

  let res: Response
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers,
      cache: method === 'GET' ? 'no-store' : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (e) {
    const message = e instanceof Error ? `网络请求失败：${e.message}` : '网络连接断开'
    hooks.onNotice?.(message, 'error')
    throw new ApiError(0, message)
  }

  let payload: Payload = {}
  const raw = await res.text()
  if (!raw && res.ok) throw new ApiError(res.status, '后端响应为空：预期 JSON 对象')
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('响应应为 JSON 对象')
      payload = parsed as Payload
    } catch {
      if (res.ok) throw new ApiError(res.status, '后端响应格式错误：预期 JSON 对象')
    }
  }
  const msg = typeof payload.error === 'string' && payload.error
    ? payload.error
    : `请求失败（HTTP ${res.status}）`
  const code = typeof payload.code === 'string' ? payload.code : undefined

  if (!res.ok) {
    const isAuth = path.startsWith('/api/auth/')
    if (res.status === 401 && !isAuth) {
      clearDashboardCache()
      hooks.onUnauthorized?.()
      hooks.onNotice?.('登录状态已失效，请重新登录', 'warning')
    } else if (res.status === 403) {
      hooks.onNotice?.(`请求被拒绝（403）：${msg}`, 'error')
    } else if (res.status >= 500) {
      hooks.onNotice?.(`后端服务错误（HTTP ${res.status}）：${msg}`, 'error')
    }
    throw new ApiError(res.status, msg, code)
  }
  // 通知发送失败仍返回 Result，保留 status/detail；业务操作的 ok:false/error 才抛错。
  if (payload.ok === false && typeof payload.error === 'string') {
    throw new ApiError(res.status, payload.error || '操作未成功', code)
  }
  return payload as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
  del: <T>(path: string) => request<T>('DELETE', path),
}

// ── 认证 ────────────────────────────────────────────────────────────
export interface AuthStatus { initialized: boolean; authenticated: boolean; csrf: string; username?: string }
export interface OkResp { ok: boolean; error?: string }
export interface LoginResp { ok: boolean; csrf: string }

// ── 通用执行记录 ────────────────────────────────────────────────────
export type RunStatus = 'running' | 'success' | 'failure' | 'canceled' | 'interrupted'
export interface Run {
  id: number
  task_id: number | null
  source: string
  kind: string
  target: string
  status: RunStatus
  started: number
  finished: number | null
  error: string
  log: string
}
export interface RunsResp { runs: Run[] }
export interface RunIdResp { run_id: number }

// ── 仪表盘 ──────────────────────────────────────────────────────────
export interface DockerInfo {
  connected: boolean; version: string; api_version: string; host: string
  os: string; arch: string; error: string
  host_cpus?: number; host_mem_bytes?: number
}
export interface ContainerCounts {
  total: number | null; running: number | null; stopped: number | null; paused: number | null; abnormal: number | null
}
export interface DashStats {
  available: boolean; cpu_percent: number | null; mem_bytes: number | null
  mem_limit: number | null; net_rx: number | null; net_tx: number | null
  io_read: number | null; io_write: number | null; scope: string
  host_cpu_percent: number | null; host_mem_percent: number | null; cpu_cores_used: number | null
  host_cpus: number | null; host_mem_bytes: number | null
}
export interface DiskInfo {
  available: boolean; images_bytes: number | null; containers_bytes: number | null
  volumes_bytes: number | null; build_cache_bytes: number | null
  reclaimable_bytes: number | null; note: string
}
export interface Sample {
  at: number; running: number | null; cpu: number | null; mem: number | null
  net_rx: number | null; net_tx: number | null; io_r: number | null; io_w: number | null
}
export interface RecentOp { at: number; actor: string; action: string; target: string; result: string }
export interface DockerEvent { time: number; type: string; action: string; name: string }
export interface DashboardData {
  docker: DockerInfo
  containers: ContainerCounts
  images: number | null; volumes: number | null; projects: number | null
  stats: DashStats
  disk: DiskInfo
  samples: Sample[]
  recent_ops: RecentOp[]
  recent_runs: Run[]
  failed_runs: Run[]
  events: DockerEvent[]
  generated_at: number
  cached: boolean; refreshing: boolean; cache_age_seconds: number; refresh_error: string
}

// ── 定时任务 ────────────────────────────────────────────────────────
export interface Task {
  id: number; name: string; kind: string; target: string; cron: string; tz: string
  enabled: boolean; options: Record<string, unknown>; created_at: number
  next_run: number | null; describe: string
}
export interface TasksResp { tasks: Task[]; tz_default: string }
export interface TaskKindOpt { value: string; label: string; target_label: string; needs_target: boolean }
export interface CronPreset { value: string; label: string }
export interface CategoryOpt { value: string; label: string; default: boolean }
export interface TaskOptionsResp {
  kinds: TaskKindOpt[]; cron_presets: CronPreset[]
  cleanup_categories: CategoryOpt[]; tz_default: string
}
export interface CronDescribeResp { valid: boolean; describe: string; next: number | null; error: string }
export interface TaskResp { task: Task }
export interface ToggleResp { enabled: boolean }

// ── Compose ─────────────────────────────────────────────────────────
export interface ComposeFiles {
  mains: string[] | null; overrides: string[] | null; selected: string[] | null; profile: string[] | null; project: string
}
export interface ComposeProject {
  dir: string; path: string; files: ComposeFiles; services: number; status: string
  issue: string; last_op: string; running: number; total: number
}
export interface ProjectsResp { root: string; projects: ComposeProject[] }
export interface ComposeService { name: string; image: string; state: string; status: string }
export interface ProjectDetailResp { project: ComposeProject; services: ComposeService[] }
export interface ComposeFileMeta { name: string; size: number; modified: number; sensitive: boolean }
export interface FilesResp { files: ComposeFileMeta[] }
export interface FileView {
  name: string; content: string; hash: string; modified: number; size: number; sensitive: boolean
}
export interface SaveFileResp { hash: string; backup: string }
export interface BackupsResp { backups: string[] }
export interface ComposeLogsResp { text: string }
export interface ComposePsResp { services: ComposeService[]; text: string }

// ── 容器 ────────────────────────────────────────────────────────────
export interface PortRow {
  container_id: string; container_name: string; project: string; service: string
  state: string; host_ip: string; host_port: number; container_port: number
  protocol: string; kind: string; conflict: boolean; conflict_with: string
}
export interface ContainerRow {
  size_rw?: number
  id: string; short_id: string; name: string; image: string; image_id: string
  state: string; status: string; health: string; created: number
  project: string; service: string; ports: PortRow[]; protected: boolean
}
export interface ContainersResp { connected: boolean; error: string; containers: ContainerRow[] }
export interface NavigationOverride { path: string; title: string; icon: string; host_port?: number }
export interface NavigationCustom { id: string; title: string; url: string; icon: string }
export interface NavigationConfig {
  overrides: Record<string, NavigationOverride>
  custom: NavigationCustom[]
}
export interface EnvEntry { key: string; value_masked: string }
export interface ContainerDetailResp {
  detail: {
    id: string; name: string; image: string; state: string; status: string
    health: string; created: number; command: string
  }
  mounts: unknown[]; networks: Record<string, unknown>; ports: PortRow[]
  labels: Record<string, string>; restart_policy: unknown
  env: EnvEntry[]; compose_project: string; protected: boolean
}
export interface ContainerOpResp { ok: boolean; error: string }
export interface ContainerLogsResp { lines: string[] }
export interface ContainerStatsResp {
  cpu_percent: number | null; mem_bytes: number | null; mem_limit: number | null
  net_rx: number | null; net_tx: number | null; io_read: number | null; io_write: number | null
  available: boolean; error?: string
}
export interface ContainerFileEntry {
  name: string; path: string; kind: 'dir' | 'file' | 'symlink' | 'link' | 'other'
  size: number; mode: string; modified: number; link_target?: string
}
export interface ContainerFilesResp { path: string; entries: ContainerFileEntry[] }
export interface ContainerFileResp {
  path: string; name: string; content_base64: string; size: number
  mode: string; modified: number; binary: boolean; truncated: boolean
}
export interface ContainerExecResp { output: string; exit_code: number; timed_out: boolean }

// ── 镜像 ────────────────────────────────────────────────────────────
export interface ImageRow {
  id: string; short_id: string; repo_tags: string[] | null; size: number; created: number
  dangling: boolean; used: boolean; containers: number; container_names: string[]
}
export interface ImagesResp { connected: boolean; error: string; images: ImageRow[] }
export interface NamedContainer { id: string; name: string }
export interface ImageDetailResp {
  detail: Record<string, unknown>; containers: NamedContainer[]; labels: Record<string, string>
}
export interface ImageDeleteResp {
  deleted: Array<{ untagged: string; deleted: string }>; error: string
}

// ── 注册表与镜像更新检查 ────────────────────────────────────────────
export interface ImageUpdateResult {
  ref: string; image_id: string; remote_image_id: string; update_available: boolean | null
  status: 'current' | 'update' | 'unknown' | 'pinned' | 'untagged'; checked_at: number; error: string
}
export interface ScanSettings { enabled: boolean; interval_minutes: number }
export interface ImageUpdatesResp {
  settings: ScanSettings; scanning: boolean; started_at: number | null
  last_scan_at: number | null; next_scan_at: number | null; results: ImageUpdateResult[]; error: string
}
export interface ComposeUpdatesResp {
  projects: Array<{ dir: string; update_available: boolean | null; images: ImageUpdateResult[]; error: string }>
  last_scan_at: number | null; next_scan_at: number | null; scanning: boolean
}
export interface RegistrySettings {
  docker_hub_mirrors: string[]; ghcr_mirrors: string[]; proxy_url: string; no_proxy: string; use_mirrors: boolean
}
export interface DockerSettingsResp {
  config: RegistrySettings
  catalog: { docker_hub: Array<{ name: string; url: string }>; ghcr: Array<{ name: string; url: string }> }
  daemon: { registry_mirrors: string[]; http_proxy: string; https_proxy: string; no_proxy: string }
  scope: string
}

// ── 数据卷 ──────────────────────────────────────────────────────────
export interface VolumeRow {
  name: string; driver: string; mountpoint: string; created: number
  labels: Record<string, string>; ref_count: number
  size: number | null; size_unknown: boolean; used_by: string[]
}
export interface VolumesResp { connected: boolean; error: string; volumes: VolumeRow[] }
export interface VolumeUser { id: string; name: string; state: string }
export interface VolumeDetailResp { detail: Record<string, unknown>; used_by: VolumeUser[] }
export interface VolumeOpResp { ok: boolean; error: string }

// ── 端口 ────────────────────────────────────────────────────────────
export interface PortsResp {
  connected: boolean; error: string; port_rows: PortRow[]; note: string
}

// ── 空间清理 ────────────────────────────────────────────────────────
export interface CleanupObject {
  id: string; name: string; type: string; size: number | null; project: string; state: string; note: string
}
export interface CleanupTarget { category: string; id: string }
export interface CleanupCategory {
  value: string; label: string; default: boolean; candidates: number
  estimate_bytes: number | null; precise: boolean; note: string
  available: boolean; objects: CleanupObject[]
}
export interface CleanupPreview {
  disk: DiskInfo; categories: CleanupCategory[]; warning: string
}

// ── 通知设置 ────────────────────────────────────────────────────────
export interface NotifyConfig {
  enabled: boolean; url_masked: string; configured: boolean
  events: string[] | Record<string, boolean>; pref: Record<string, boolean>
  instance: string; test_mode: boolean
}
export interface NotifyResult {
  ok: boolean; status: string; detail: string; at: number; masked_url: string
}
export interface NotifyResp { config: NotifyConfig; results: NotifyResult[] }

// ── 健康检查 ────────────────────────────────────────────────────────
export interface HealthResp { status: string; version?: string; commit?: string }
export interface SystemResp {
  version: string; commit: string
  self_update: { available: boolean; current_image: string; current_image_id: string; container_id: string; container_name: string; reason: string }
}
export interface SystemUpdateResp { run_id: number; restarting: boolean }
export interface ReadyResp { status: string; docker: boolean }
