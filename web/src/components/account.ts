export const MIN_PASSWORD_LENGTH = 6
export const DEFAULT_UPDATE_IMAGE = 'ghcr.io/wjma-git/dockerman:latest'
export const UPDATE_CHECK_WINDOW = 180_000

export interface SystemInfo {
  version: string
  commit?: string
  self_update?: { available: boolean; current_image?: string; current_image_id?: string; container_id?: string; container_name?: string; reason?: string }
}

export interface UpdateReceipt { run_id: number; restarting: boolean }

export function isSystemInfo(value: unknown): value is SystemInfo {
  if (!value || typeof value !== 'object') return false
  const info = value as SystemInfo
  return typeof info.version === 'string' && !!info.version.trim()
    && (info.commit === undefined || typeof info.commit === 'string')
    && (info.self_update === undefined || (typeof info.self_update === 'object' && info.self_update !== null
      && typeof info.self_update.available === 'boolean'
      && [info.self_update.current_image, info.self_update.current_image_id, info.self_update.container_id, info.self_update.container_name, info.self_update.reason].every((v) => v === undefined || typeof v === 'string')))
}

export function updateOutcome({ healthy, before, current, runStatus }: {
  healthy: boolean
  before: SystemInfo
  current: SystemInfo | null
  runStatus?: string
}): 'waiting' | 'verified' | 'failed' {
  if (!healthy || !current || !isSystemInfo(current)) {
    return runStatus && ['failure', 'canceled'].includes(runStatus) ? 'failed' : 'waiting'
  }
  const changed = before.version !== current.version
    || (!!before.commit && !!current.commit && before.commit !== current.commit)
    || (!!before.self_update?.current_image_id && !!current.self_update?.current_image_id
      && before.self_update.current_image_id !== current.self_update.current_image_id)
    || (!!before.self_update?.container_id && !!current.self_update?.container_id
      && before.self_update.container_id !== current.self_update.container_id)
  // Shutdown may interrupt the old run: the healthy replacement and a finished helper are the commit evidence.
  if (changed && current.self_update?.available === true) return 'verified'
  if (runStatus && ['failure', 'canceled', 'interrupted'].includes(runStatus) && current.self_update?.available === true) return 'failed'
  return 'waiting'
}

export async function readMonitor<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json() as Promise<T>
}
