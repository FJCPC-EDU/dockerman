import { useCallback, useMemo, useState } from 'react'
import { api, qs, type Run } from '../api'
import { useLoad } from '../lib'

interface RunsResp { runs: Run[] }

export function useComposeLastRuns() {
  const load = useLoad<RunsResp>(() => api.get<RunsResp>(`/api/runs${qs({ limit: 200 })}`))
  const [overrides, setOverrides] = useState<Record<string, number>>({})
  const byDir = useMemo(() => {
    const map: Record<string, number> = {}
    for (const run of load.data?.runs ?? []) {
      if (!run.kind.startsWith('compose_')) continue
      map[run.target] = Math.max(map[run.target] ?? 0, run.id)
    }
    for (const [dir, id] of Object.entries(overrides)) map[dir] = Math.max(map[dir] ?? 0, id)
    return map
  }, [load.data, overrides])
  const setLatest = useCallback((dir: string, id: number) => {
    setOverrides((prev) => ({ ...prev, [dir]: Math.max(prev[dir] ?? 0, id) }))
  }, [])
  const reload = load.reload
  return { byDir, reload, setLatest }
}