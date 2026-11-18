import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  api, qs, seg, ApiError, type BackupsResp, type ComposeFileMeta, type ComposeFiles,
  type ComposeLogsResp, type ComposeProject, type ComposePsResp, type FileView, type FilesResp,
  type ContainerRow, type ContainerStatsResp, type ContainersResp, type OkResp, type ProjectDetailResp, type ProjectsResp, type Run, type RunIdResp, type SaveFileResp, type SystemResp,
  type ComposeUpdatesResp as ComposeUpdates,
} from '../api'
import { fmtBytes, fmtNum, fmtPercent, fmtTime, notify, useInterval, useLoad } from '../lib'
import './enhancements.css'
import './compose-cards.css'
import DataTable, { type Column } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import Drawer, { DetailRow, DetailSection } from '../components/Drawer'
import { Field, Modal } from '../components/Modal'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import LogPanel from '../components/LogPanel'
import { containerPortMappings } from './Containers'
import StateBlock, { classifyError } from '../components/StateBlock'

const OPS = [
  { op: 'config', label: '校验配置' }, { op: 'up', label: '部署 up -d' },
  { op: 'start', label: '启动' }, { op: 'stop', label: '停止' },
  { op: 'restart', label: '重启' }, { op: 'pull', label: '拉取镜像' },
  { op: 'update', label: '更新（pull + up -d）' }, { op: 'down', label: '移除 down' },
]

type ProjectUpdate = ComposeUpdates['projects'][number]
export function hasComposeUpdate(update?: ProjectUpdate): boolean {
  return update?.update_available === true || (update?.images ?? []).some((i) => i.status === 'update' || i.update_available === true)
}
export function composeProjectContainers(project: ComposeProject, containers: ContainersResp['containers']): ContainersResp['containers'] {
  return containers.filter((c) => c.project === (project.files?.project || project.dir))
}
export function isSelfProject(project: ComposeProject, containers: ContainersResp['containers'], selfContainerId = ''): boolean {
  return composeProjectContainers(project, containers).some((c) => c.protected || (selfContainerId !== '' && c.id === selfContainerId))
}
export interface ComposeResourceSnapshot {
  key: string; sample: ContainerStatsResp | null; sampledAt: number | null; error: string; stale: boolean
}
type ComposeStatsResult = { sample: ContainerStatsResp | null; error: string }
export function composeResourceSnapshot(container: ContainerRow, result: ComposeStatsResult | undefined, sampledAt: number, previous?: ComposeResourceSnapshot): ComposeResourceSnapshot {
  const key = JSON.stringify([container.id, container.state])
  const sample = container.state === 'running' && result?.sample?.available === true && !result.sample.error && !result.error ? result.sample : null
  const retained = previous?.key === key ? previous : undefined
  return { key, sample: sample ?? retained?.sample ?? null, sampledAt: sample ? sampledAt : retained?.sampledAt ?? null, error: result?.error || '', stale: sample === null }
}

export interface ComposeRunContext { id: number; dir: string; op: string }
export function isComposeRunTerminal(run: Run, context: ComposeRunContext | null): boolean {
  return context !== null && run.id === context.id && run.target === context.dir && run.kind === `compose_${context.op}`
    && ['success', 'failure', 'canceled', 'interrupted'].includes(run.status)
}

export default function Compose() {
  const list = useLoad<ProjectsResp>(() => api.get<ProjectsResp>('/api/compose/projects'))
  const [containerList, setContainerList] = useState<ContainersResp | null>(null)
  const [containerError, setContainerError] = useState<ApiError | null>(null)
  const [resources, setResources] = useState<Record<string, ComposeResourceSnapshot>>({})
  const [statsTick, setStatsTick] = useState(0)
  const statsRound = useRef<Promise<void> | null>(null)
  const updates = useLoad<ComposeUpdates>(() => api.get<ComposeUpdates>('/api/compose/updates'))
  useInterval(() => { if (!updates.loading) updates.reload() }, updates.data?.scanning ? 2000 : 20000)
  const [updateCheckDir, setUpdateCheckDir] = useState<string | null>(null)
  const [selfUpdateDir, setSelfUpdateDir] = useState<string | null>(null)
  const updateRequest = useRef(0)
  const [params] = useSearchParams()
  const requestedProject = params.get('project')
  const requestedHandled = useRef<string | null>(null)
  const [selectedOps, setSelectedOps] = useState<Record<string, string>>({})
  const [scanBusy, setScanBusy] = useState(false)
  const [detailDir, setDetailDir] = useState<string | null>(null)
  const detail = useLoad<ProjectDetailResp | null>(() => detailDir ? api.get<ProjectDetailResp>(`/api/compose/projects/${seg(detailDir)}`) : Promise.resolve(null), [detailDir])
  const [filesDir, setFilesDir] = useState<string | null>(null)
  const files = useLoad<FilesResp | null>(() => filesDir ? api.get<FilesResp>(`/api/compose/projects/${seg(filesDir)}/files`) : Promise.resolve(null), [filesDir])
  const backups = useLoad<BackupsResp | null>(() => filesDir ? api.get<BackupsResp>(`/api/compose/projects/${seg(filesDir)}/backups`) : Promise.resolve(null), [filesDir])
  const [editingFile, setEditingFile] = useState<string | null>(null)
  const [fileView, setFileView] = useState<FileView | null>(null)
  const [content, setContent] = useState('')
  const [baseHash, setBaseHash] = useState('')
  const [reveal, setReveal] = useState(false)
  const [fileError, setFileError] = useState('')
  const [fileBusy, setFileBusy] = useState(false)
  const [conflict, setConflict] = useState<string | null>(null)
  const fileRequest = useRef(0)
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [confirmAction, setConfirmAction] = useState<(() => void) | null>(null)
  const [cfgDir, setCfgDir] = useState<string | null>(null)
  const [cfgFiles, setCfgFiles] = useState<ComposeFiles | null>(null)
  const [cfgBusy, setCfgBusy] = useState(false)
  const [runId, setRunId] = useState<number | null>(null)
  const [runTitle, setRunTitle] = useState('执行日志')
  const [runDir, setRunDir] = useState<string | null>(null)
  const [runExpanded, setRunExpanded] = useState(false)
  const [runMount, setRunMount] = useState<HTMLDivElement | null>(null)
  const [opBusy, setOpBusy] = useState(false)
  const [runActive, setRunActive] = useState(false)
  const runContext = useRef<ComposeRunContext | null>(null)
  const opPending = useRef(false), opRequest = useRef(0), alive = useRef(true)
  const [quick, setQuick] = useState<{ dir: string; op: 'ps' | 'logs'; text: string; services: ComposePsResp['services'] } | null>(null)
  const [quickTarget, setQuickTarget] = useState<{ dir: string; op: 'ps' | 'logs' } | null>(null)
  const [quickBusy, setQuickBusy] = useState(false)
  const [quickError, setQuickError] = useState('')
  const quickRequest = useRef(0), quickPending = useRef(false)
  const projects = list.data?.projects ?? []
  const projectsRef = useRef(projects)
  projectsRef.current = projects
  const dirty = fileView !== null && content !== fileView.content
  const canSave = !!fileView && (!fileView.sensitive || reveal) && !!baseHash && dirty && !fileBusy && !conflict

  useEffect(() => {
    if (!requestedProject) { requestedHandled.current = null; return }
    const p = projects.find((p) => p.dir === requestedProject || p.files?.project === requestedProject)
    if (p && requestedHandled.current !== requestedProject) { requestedHandled.current = requestedProject; setDetailDir(p.dir) }
  }, [requestedProject, list.data])

  useEffect(() => {
    let live = true
    let timer = 0
    setResources((prev) => Object.fromEntries(Object.entries(prev).map(([dir, value]) => [dir, { ...value, stale: true }])))
    const poll = async () => {
      try {
        const response = await api.get<ContainersResp>('/api/containers')
        if (!live) return
        if (response?.connected !== true || response.error || !Array.isArray(response.containers)) throw new Error(response?.error || 'Docker 未连接，容器归属列表尚未就绪')
        const rows = response.containers
        if (rows.some((c) => !c || typeof c.id !== 'string' || !c.id || typeof c.state !== 'string' || typeof c.project !== 'string') || new Set(rows.map((c) => c.id)).size !== rows.length) throw new Error('容器归属列表格式错误，等待重新读取')
        setContainerList(response); setContainerError(null)
        const names = new Set(projectsRef.current.map((p) => p.files?.project || p.dir))
        const ids = rows.filter((c) => c.state === 'running' && names.has(c.project)).map((c) => c.id)
        const results: Record<string, ComposeStatsResult> = {}
        let next = 0
        await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
          while (live && next < ids.length) {
            const id = ids[next++]
            try {
              const sample = await api.get<ContainerStatsResp>(`/api/containers/${seg(id)}/stats`)
              if (sample?.available !== true || sample.error) throw new Error(sample?.error || '统计暂不可用')
              results[id] = { sample, error: '' }
            } catch (e) { results[id] = { sample: null, error: e instanceof Error ? e.message : String(e) } }
          }
        }))
        // Publish one complete round, never a mixture of old and new service values.
        if (live) setResources((prev) => Object.fromEntries(rows.filter((c) => names.has(c.project)).map((c) => [c.id, composeResourceSnapshot(c, results[c.id], Date.now() / 1000, prev[c.id])])))
      } catch (e) {
        if (live) {
          setContainerError(e instanceof ApiError ? e : new ApiError(503, e instanceof Error ? e.message : String(e)))
          setResources((prev) => Object.fromEntries(Object.entries(prev).map(([dir, value]) => [dir, { ...value, stale: true }])))
        }
      } finally { if (live) timer = window.setTimeout(start, 3000) }
    }
    const start = async () => {
      // api.get has no abort option; replacement/unmount waits for the cancelled round.
      await statsRound.current
      if (live) statsRound.current = poll()
    }
    // StrictMode replay clears this timer before the first shared list request.
    timer = window.setTimeout(start, 0)
    return () => { live = false; window.clearTimeout(timer) }
  }, [statsTick])
  useEffect(() => () => { fileRequest.current += 1 }, [filesDir])
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; quickRequest.current += 1; updateRequest.current += 1; opRequest.current += 1; runContext.current = null }
  }, [])

  function refreshProjects() { list.reload(); setStatsTick((t) => t + 1) }
  function openFiles(dir: string) { setDetailDir(null); setFilesDir(dir) }
  function openConfigure(p: ComposeProject) {
    setDetailDir(null); setCfgDir(p.dir)
    setCfgFiles({ ...p.files, mains: p.files?.mains ?? [], overrides: p.files?.overrides ?? [], selected: p.files?.selected ?? [], profile: p.files?.profile ?? [], project: p.files?.project ?? '' })
  }
  function clearEditor() {
    fileRequest.current += 1; setEditingFile(null); setFileView(null); setContent(''); setBaseHash(''); setReveal(false); setConflict(null); setFileError('')
  }
  function discardDraft(action: () => void) {
    if (!dirty) { action(); return }
    setConfirm({ title: '放弃未保存的编辑？', objects: [editingFile || '当前配置文件'], impact: '当前输入尚未保存；继续会丢弃编辑内容，磁盘上的配置保持原样。', deletesData: false, confirmLabel: '放弃编辑并继续' })
    setConfirmAction(() => action)
  }
  function closeEditor() { if (!fileBusy) discardDraft(clearEditor) }

  async function scan() {
    if (scanBusy) return
    setScanBusy(true)
    try { list.setData(await api.post<ProjectsResp>('/api/compose/scan')); notify('已重新扫描项目目录', 'success') }
    catch (e) { notify(e instanceof Error ? e.message : '扫描失败', 'error') }
    finally { setScanBusy(false) }
  }

  async function openFile(dir: string, name: string, show = false) {
    if (fileBusy) return
    const id = ++fileRequest.current
    setEditingFile(name); setFileView(null); setContent(''); setBaseHash(''); setReveal(false)
    setFileError(''); setConflict(null); setFileBusy(true)
    try {
      const v = await api.get<FileView>(`/api/compose/projects/${seg(dir)}/file${qs({ name, reveal: show ? 1 : '' })}`)
      if (id !== fileRequest.current) return
      setFileView(v); setContent(v.content); setBaseHash(v.hash); setReveal(show)
    } catch (e) { if (id === fileRequest.current) setFileError(e instanceof Error ? e.message : '读取文件失败') }
    finally { if (id === fileRequest.current) setFileBusy(false) }
  }

  async function toggleReveal() {
    if (!filesDir || !editingFile || fileBusy || dirty) return
    const id = ++fileRequest.current
    const next = !reveal
    setFileBusy(true); setFileError('')
    try {
      const v = await api.get<FileView>(`/api/compose/projects/${seg(filesDir)}/file${qs({ name: editingFile, reveal: next ? 1 : '' })}`)
      if (id !== fileRequest.current) return
      setFileView(v); setContent(v.content); setBaseHash(v.hash); setReveal(next); setConflict(null)
    } catch (e) { if (id === fileRequest.current) setFileError(e instanceof Error ? e.message : '读取失败') }
    finally { if (id === fileRequest.current) setFileBusy(false) }
  }

  async function saveFile() {
    if (!canSave || !filesDir || !editingFile) return
    const id = ++fileRequest.current
    const savedContent = content
    setFileBusy(true); setFileError(''); setConflict(null)
    try {
      const r = await api.put<SaveFileResp>(`/api/compose/projects/${seg(filesDir)}/file`, { name: editingFile, content: savedContent, baseHash })
      if (id !== fileRequest.current) return
      setBaseHash(r.hash); setFileView((v) => v ? { ...v, hash: r.hash, content: savedContent } : v)
      files.reload(); backups.reload(); list.reload(); detail.reload()
      notify(`仅保存配置，未部署${r.backup ? `（备份：${r.backup}）` : ''}；如需生效请另行部署`, 'success')
    } catch (e) {
      if (id !== fileRequest.current) return
      const msg = e instanceof Error ? e.message : '保存失败'
      if (e instanceof ApiError && e.status === 409) setConflict(msg)
      setFileError(`${msg}；当前编辑内容已保留`)
    } finally { if (id === fileRequest.current) setFileBusy(false) }
  }

  function askRestore(dir: string, backup: string) {
    setConfirm({ title: '恢复配置备份', objects: [`备份 ${backup}`, `项目目录 ${dir}`], impact: '覆盖当前配置文件内容；仅恢复配置，不自动部署、不重建容器、不删除项目目录或数据卷。', deletesData: false, confirmLabel: '仅恢复配置文件', extra: '恢复后如需生效，请另行执行「部署 up -d」。' })
    setConfirmAction(() => () => void restore(dir, backup))
  }
  async function restore(dir: string, backup: string) {
    if (restoreBusy || fileBusy) return
    setRestoreBusy(true)
    try {
      await api.post<OkResp>(`/api/compose/projects/${seg(dir)}/restore`, { backup })
      if (filesDir === dir) { clearEditor(); files.reload(); backups.reload() }
      list.reload(); detail.reload(); notify('已恢复配置文件（仅配置，未部署）', 'success')
    } catch (e) { notify(e instanceof Error ? e.message : '恢复失败', 'error') }
    finally { setRestoreBusy(false) }
  }

  async function configure() {
    if (!cfgDir || !cfgFiles || cfgBusy) return
    if (!(cfgFiles.mains ?? []).some((m) => (cfgFiles.selected ?? []).includes(m))) { notify('请至少选择一个主 Compose 文件', 'warning'); return }
    setCfgBusy(true)
    try {
      await api.post<{ files: ComposeFiles }>(`/api/compose/projects/${seg(cfgDir)}/configure`, cfgFiles)
      setCfgDir(null); setCfgFiles(null); list.reload(); detail.reload(); notify('文件组合已保存（未部署）', 'success')
    } catch (e) { notify(e instanceof Error ? e.message : '确认失败', 'error') }
    finally { setCfgBusy(false) }
  }

  async function readUpdateTarget(dir: string): Promise<ComposeProject | null> {
    const [latest, containers, system] = await Promise.all([
      api.get<ProjectDetailResp>(`/api/compose/projects/${seg(dir)}`),
      api.get<ContainersResp>('/api/containers'),
      api.get<SystemResp>('/api/system'),
    ])
    if (!alive.current) return null
    if (!containers.connected || containers.error) throw new Error(containers.error || 'Docker 未连接，项目归属尚未确认')
    if (isSelfProject(latest.project, containers.containers ?? [], system.self_update?.container_id ?? '')) {
      setSelfUpdateDir(dir)
      notify('此项目包含 DockerMan 自身，请使用右上角账户面板的「更新 DockerMan」；该入口通过 /api/system/update 交接助手与核验重连。其它项目仍可一键更新。', 'warning')
      return null
    }
    return latest.project
  }
  async function prepareUpdate(dir: string) {
    if (opBusy || runActive || scanBusy || updateCheckDir !== null || confirm !== null) return
    if (dirty) { notify('存在未保存编辑；请先保存或关闭编辑，再更新磁盘上的 Compose 配置。当前输入已保留。', 'warning'); return }
    const id = ++updateRequest.current
    setUpdateCheckDir(dir)
    try {
      const project = await readUpdateTarget(dir)
      if (id !== updateRequest.current || !project) return
      list.reload(); updates.reload()
      const pending = updates.data?.projects.find((p) => p.dir === dir)
      setConfirm({
        title: '更新 Compose 项目（pull + up -d）',
        objects: [`项目：${project.files?.project || dir}`, `目录：${project.path || dir}`, `当前状态：${project.status} · 运行 ${project.running}/${project.total}`, `磁盘文件组合：${project.files?.selected?.join(' + ') || '尚未确认'}`, ...(pending?.images ?? []).filter((i) => i.status === 'update' || i.update_available === true).map((i) => `待更新引用：${i.ref}（检查于 ${fmtTime(i.checked_at)}）`)],
        impact: '使用现有 update 操作：先拉取镜像，再部署 up -d。服务可能短暂中断，重建容器的可写层会被替换；保留项目配置与数据卷。不会保存当前编辑或触发全局更新。',
        deletesData: true, confirmLabel: '确认更新此项目', extra: '上次镜像检查只是提示；本次已重新读取项目状态，执行前再次核对自身归属。提交仅表示已排队，成功与失败均以真实执行日志为准。',
      })
      setConfirmAction(() => () => void op(dir, 'update', '更新（pull + up -d）'))
    } catch (e) { if (id === updateRequest.current) notify(e instanceof Error ? e.message : '项目状态读取失败', 'error') }
    finally { if (id === updateRequest.current) setUpdateCheckDir(null) }
  }

  async function op(dir: string, operation: string, label: string) {
    if (opPending.current || runContext.current || runActive) return
    const id = ++opRequest.current
    opPending.current = true; setOpBusy(true)
    try {
      if (operation === 'update' && !await readUpdateTarget(dir)) return
      if (id !== opRequest.current || !alive.current) return
      const r = await api.post<RunIdResp>(`/api/compose/projects/${seg(dir)}/op`, { op: operation, tail: 200 })
      if (id !== opRequest.current || !alive.current) return
      if (!Number.isSafeInteger(r?.run_id) || r.run_id <= 0) throw new Error('操作提交回执缺少有效 run_id，请刷新列表确认实际状态')
      runContext.current = { id: r.run_id, dir, op: operation }
      setRunTitle(`${label} · ${dir}`); setRunDir(dir); setRunId(r.run_id); setRunExpanded(true); setRunActive(true)
      notify(`已提交「${label}」，执行 ID ${r.run_id}；项目内执行窗持续显示真实日志`, 'info')
    } catch (e) { if (id === opRequest.current && alive.current) notify(e instanceof Error ? e.message : '操作提交失败', 'error') }
    finally { if (id === opRequest.current && alive.current) { opPending.current = false; setOpBusy(false) } }
  }
  function finishRun(run: Run) {
    const context = runContext.current
    if (!alive.current || !context || !isComposeRunTerminal(run, context)) return
    runContext.current = null; setRunActive(false)
    refreshProjects(); updates.reload()
    if (detailDir === context.dir) detail.reload()
    if (quickTarget?.dir === context.dir) {
      if (quickTarget.op === 'logs') void quickView(context.dir, 'logs')
      else closeQuick()
    }
    notify(`${context.dir} 操作结束：${run.status === 'success' ? '成功' : run.status}${run.error ? ` · ${run.error}` : ''}`, run.status === 'success' ? 'success' : 'error')
  }
  function askOp(dir: string, operation: string, label: string) {
    if (operation === 'update') { void prepareUpdate(dir); return }
    if (operation !== 'down') { void op(dir, operation, label); return }
    setConfirm({ title: '移除 Compose 项目容器（down）', objects: [`项目 ${dir}`], impact: '停止并移除该项目的容器和网络，容器可写层将丢失；默认保留数据卷、镜像与项目目录。', deletesData: true, confirmLabel: '执行 down（保留卷）' })
    setConfirmAction(() => () => void op(dir, operation, label))
  }

  function closeQuick() { quickRequest.current += 1; quickPending.current = false; setQuickTarget(null); setQuick(null); setQuickError(''); setQuickBusy(false) }
  async function quickView(dir: string, operation: 'ps' | 'logs') {
    if (quickPending.current) return
    const id = ++quickRequest.current
    quickPending.current = true; setQuickTarget({ dir, op: operation }); setQuickBusy(true); setQuickError(''); setQuick(null)
    try {
      if (operation === 'ps') {
        const r = await api.get<ComposePsResp>(`/api/compose/projects/${seg(dir)}/ps`)
        if (alive.current && id === quickRequest.current) setQuick({ dir, op: 'ps', text: r.text ?? '', services: r.services ?? [] })
      } else {
        const r = await api.get<ComposeLogsResp>(`/api/compose/projects/${seg(dir)}/logs${qs({ tail: 200 })}`)
        if (alive.current && id === quickRequest.current) setQuick({ dir, op: 'logs', text: r.text ?? '', services: [] })
      }
    } catch (e) { if (alive.current && id === quickRequest.current) setQuickError(e instanceof Error ? e.message : '读取失败') }
    finally { if (alive.current && id === quickRequest.current) { quickPending.current = false; setQuickBusy(false) } }
  }

  function executeProject(p: ComposeProject, action: string) {
    const operation = OPS.find((o) => o.op === action)
    if (operation) { askOp(p.dir, operation.op, operation.label); return }
    if (action === 'ps' || action === 'logs') { void quickView(p.dir, action); return }
    if (action === 'detail') setDetailDir(p.dir)
    if (action === 'files') openFiles(p.dir)
    if (action === 'configure') openConfigure(p)
  }
  function containerBranch(c: ContainerRow) {
    const snapshot = resources[c.id]?.key === JSON.stringify([c.id, c.state]) ? resources[c.id] : null
    const sample = snapshot?.sample
    const stale = !!sample && (!!containerError || snapshot?.stale)
    const unknown = sample && Object.entries(sample).some(([key, value]) => key !== 'available' && key !== 'error' && (typeof value !== 'number' || !Number.isFinite(value) || value < 0))
    const state = containerError ? '归属暂不可用' : c.state !== 'running' ? '非运行中 · 暂不可用' : snapshot?.error ? `采样失败：${snapshot.error}` : !sample || snapshot?.stale ? '等待采样' : unknown ? '部分指标未知' : '最新快照'
    const ports = containerPortMappings(c.ports ?? [])
    return <li key={c.id} className="compose-container-branch" data-container-id={c.id}>
      <details open className="compose-container">
        <summary><strong>{c.name}</strong><span className="text-muted">{c.service || '未标注服务'}</span><StatusTag value={c.state} />{c.protected && <span className="tag tag-warning">DockerMan 自身 · 受保护</span>}</summary>
        <dl className="compose-container-info">
          <div><dt>镜像</dt><dd className="mono">{c.image || '—'}</dd></div>
          <div><dt>容器 ID</dt><dd className="mono" title={c.id}>{c.short_id || c.id}</dd></div>
          <div><dt>状态 / 健康</dt><dd>{c.status || c.state} · {c.health || '未配置健康检查'}</dd></div>
          <div><dt>端口映射</dt><dd className="mono">{ports.join(' · ') || '—'}</dd></div>
          <div><dt>创建时间</dt><dd>{fmtTime(c.created)}</dd></div>
        </dl>
        <div className="compose-card-line" role="region" tabIndex={0} aria-label={`${c.name} 资源统计，可横向滚动`}>
          <span className="compose-resource-field" title="此容器的 CPU 使用率，多核可超过 100%">CPU <strong>{fmtPercent(sample?.cpu_percent, 2)}</strong></span>
          <span className="compose-resource-field" title="此容器的内存用量 / 限额">内存 <strong>{fmtBytes(sample?.mem_bytes)} / {fmtBytes(sample?.mem_limit)}</strong></span>
          <span className="compose-resource-field" title="此容器累计接收 / 发送字节，不是速率">网络 ↓ / ↑ <strong>{fmtBytes(sample?.net_rx)} / {fmtBytes(sample?.net_tx)}</strong></span>
          <span className="compose-resource-field" title="此容器累计读取 / 写入字节">I/O 读 / 写 <strong>{fmtBytes(sample?.io_read)} / {fmtBytes(sample?.io_write)}</strong></span>
          <span className={`compose-resource-state ${containerError || snapshot?.error ? 'text-danger' : 'text-muted'}`} title={`${containerError?.message || state}${snapshot?.sampledAt ? ` · ${fmtTime(snapshot.sampledAt)}` : ''}`}>{stale ? '旧快照 · ' : ''}{state}</span>
        </div>
        <Link className="link-btn" to={`/containers${qs({ id: c.id })}`}>查看容器详情 →</Link>
      </details>
    </li>
  }
  function projectFooter(p: ComposeProject) {
    const rows = composeProjectContainers(p, containerList?.containers ?? [])
    const selection = Object.prototype.hasOwnProperty.call(selectedOps, p.dir) ? selectedOps[p.dir] : 'config'
    const isRun = OPS.some((o) => o.op === selection)
    const self = isSelfProject(p, containerList?.containers ?? [])
    const protectedOp = self && isRun && !['config', 'pull'].includes(selection)
    const disabled = protectedOp || (isRun ? opBusy || runActive || scanBusy || updateCheckDir !== null || confirm !== null : (selection === 'ps' || selection === 'logs') && quickBusy)
    const hasRun = runDir === p.dir && runId !== null
    const logsOpen = quickTarget?.dir === p.dir && quickTarget.op === 'logs'
    return <div className="compose-card-stack" onClick={(e) => e.stopPropagation()}>
      <div className="compose-card-actions" role="group" aria-label={`${p.files?.project || p.dir} 操作`}>
        <select className="input" value={selection} aria-label={`${p.files?.project || p.dir} 操作选择`} onChange={(e) => setSelectedOps((prev) => ({ ...prev, [p.dir]: e.target.value }))}>
          {OPS.map((o) => <option key={o.op} value={o.op} disabled={self && !['config', 'pull'].includes(o.op)}>{o.label}</option>)}
          <option value="ps">查看服务（ps）</option><option value="logs">查看日志（logs）</option><option value="detail">项目详情</option><option value="files">文件 / 备份</option><option value="configure">文件组合</option>
        </select>
        <button type="button" className={`btn ${selection === 'down' ? 'btn-danger' : 'btn-primary'} btn-xs`} disabled={disabled} title={protectedOp ? 'DockerMan 自身项目请使用账户面板的自更新入口' : undefined} onClick={() => executeProject(p, selection)}>执行</button>
      </div>
      <details open className="compose-containers">
        <summary>容器 <span className="text-muted">{containerList ? `(${rows.length})` : ''}</span></summary>
        {containerError && <p className="text-danger small">归属暂不可用：{containerError.message}；保留上次容器列表。</p>}
        {rows.length ? <ul className="compose-container-tree">{rows.map(containerBranch)}</ul> : <p className="text-muted small">{!containerList ? '正在读取项目容器…' : containerError ? '等待重新读取归属列表' : '此项目暂无容器'}</p>}
      </details>
      <div className="compose-console-grid">
        <section className="compose-console-column" aria-label={`${p.dir} 执行窗`}>
          <div className="compose-console-head"><h4>执行窗</h4>{hasRun ? <button type="button" className="link-btn" aria-expanded={runExpanded} onClick={() => setRunExpanded((v) => !v)}>{runExpanded ? '收起' : '展开'}</button> : <span className="text-muted small">执行后展开</span>}{hasRun && runActive && <span className="tag tag-info">执行中</span>}</div>
          {hasRun && runExpanded && <div className="compose-run-slot" ref={setRunMount} />}
        </section>
        <section className="compose-console-column" aria-label={`${p.dir} 日志窗`}>
          <div className="compose-console-head"><button type="button" className="link-btn" aria-expanded={logsOpen} aria-label={`${p.files?.project || p.dir} 日志窗`} onClick={() => logsOpen ? closeQuick() : void quickView(p.dir, 'logs')}>日志窗 {logsOpen ? '⌃' : '⌄'}</button>{logsOpen && <button type="button" className="link-btn" disabled={quickBusy} onClick={() => void quickView(p.dir, 'logs')}>刷新日志</button>}</div>
          {logsOpen && <div className="compose-project-logs">{quickBusy ? <StateBlock kind="loading" message="正在读取真实 Compose 日志…" /> : quickError ? <StateBlock kind="error" message={quickError} onRetry={() => void quickView(p.dir, 'logs')} /> : <pre className="log-body">{quick?.text || '（无日志内容）'}</pre>}</div>}
        </section>
      </div>
    </div>
  }

  const columns: Array<Column<ComposeProject>> = [
    { key: 'dir', title: '项目', hideCardLabel: true, render: (p) => <strong>{p.files?.project || p.dir}</strong>, sortValue: (p) => p.files?.project || p.dir },
    { key: 'update', title: '更新', render: (p) => {
      const update = updates.data?.projects.find((u) => u.dir === p.dir)
      const unknown = update?.error || update?.update_available === null || update?.images?.some((i) => i.status === 'unknown')
      return hasComposeUpdate(update) ? <button type="button" className="tag tag-warning update-tag" disabled={opBusy || runActive || scanBusy || updateCheckDir !== null || confirm !== null} onClick={(e) => { e.stopPropagation(); void prepareUpdate(p.dir) }} aria-label={`更新项目 ${p.files?.project || p.dir}`} title="重新读取项目状态后确认更新">{updateCheckDir === p.dir ? '核对中…' : '有更新 · 点击更新'}</button> : <span className={`tag tag-${unknown ? 'warning' : 'muted'}`} title={update?.error || undefined}>{!update ? '未扫描' : unknown ? '检查未知' : update.images?.length ? '暂无更新' : '无可比较镜像'}</span>
    } },
    { key: 'files', title: '文件组合', render: (p) => <div className="cell-stack"><span>主文件：{p.files?.mains?.join(', ') || '—'}</span><span className="text-muted small">已选：{p.files?.selected?.join(', ') || '未确认'}</span>{(p.files?.mains?.length ?? 0) > 1 && <span className="tag tag-warning">多主文件</span>}</div> },
    { key: 'status', title: '状态', render: (p) => <div className="cell-stack"><StatusTag value={p.status} />{isSelfProject(p, containerList?.containers ?? []) && <span className="tag tag-warning">DockerMan 自身 · 受保护</span>}</div>, sortValue: (p) => p.status },
  ]
  const fileColumns: Array<Column<ComposeFileMeta>> = [
    { key: 'name', title: '文件名', render: (f) => <Copyable value={f.name} />, sortValue: (f) => f.name },
    { key: 'size', title: '大小', render: (f) => fmtBytes(f.size), sortValue: (f) => f.size },
    { key: 'modified', title: '修改时间', render: (f) => fmtTime(f.modified), sortValue: (f) => f.modified },
    { key: 'sensitive', title: '敏感', render: (f) => f.sensitive ? <span className="tag tag-warning">敏感内容</span> : '否' },
    { key: 'act', title: '操作', render: (f) => <button type="button" className="btn btn-secondary btn-xs" disabled={fileBusy || restoreBusy} onClick={() => filesDir && discardDraft(() => void openFile(filesDir, f.name))}>查看 / 编辑</button> },
  ]
  const editedMeta = (files.data?.files ?? []).find((f) => f.name === editingFile)
  const serviceRows = detail.data?.services ?? []

  return (
    <div className="page-body compose-page">
      <div className="page-head">
        <div><h1>Compose 项目</h1><p className="text-muted">项目根目录：<Copyable value={list.data?.root ?? '—'} />。保存配置 ≠ 部署；down 默认保留卷与项目目录。</p></div>
        <div className="head-actions">
          <button type="button" className="btn btn-secondary btn-sm" disabled={list.loading || scanBusy} onClick={refreshProjects}>刷新列表</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={scanBusy || list.loading} onClick={() => void scan()}>{scanBusy ? '扫描中…' : '重新扫描'}</button>
        </div>
      </div>
      <div className="callout callout-info scan-summary" role="status"><span>{updates.data?.scanning ? '镜像检查进行中…' : '更新提示来自镜像检查'} · 上次 {fmtTime(updates.data?.last_scan_at)} · 下次 {fmtTime(updates.data?.next_scan_at)}</span><button type="button" className="link-btn" disabled={updates.loading} onClick={updates.reload}>刷新更新状态</button></div>
      {updates.error && <div className="callout callout-warn">更新提示读取失败：{updates.error.message}；已有标签为上次快照，不代表当前检查结果。</div>}
      {selfUpdateDir && <div className="callout callout-warn" role="status">项目「{selfUpdateDir}」包含 DockerMan 自身。请点击右上角账户 →「更新 DockerMan」，专用入口通过 /api/system/update 核验助手交接与服务重连；其它项目仍使用本页的一键更新。</div>}
      {updateCheckDir && <div className="callout callout-info" role="status">正在核对项目「{updateCheckDir}」的最新状态与自身归属…</div>}
      {requestedProject && !list.loading && !list.error && !projects.some((p) => p.dir === requestedProject || p.files?.project === requestedProject) && <div className="callout callout-warn">未找到归属项目「{requestedProject}」，可重新扫描或选择下方实际项目。</div>}
      {containerError && <div className="callout callout-warn" role="status">容器列表读取失败：{containerError.message}；保留上次归属及各容器旧快照，自动重试。</div>}
      <section className="card-section">
        <h2>项目列表</h2>
        <p className="text-muted small">容器与资源按项目展开；运行容器每轮完成 3 秒后采样，网络 / I/O 为累计字节。执行窗与日志窗在对应项目内展开。</p>
        <DataTable columns={columns} rows={list.data?.projects ?? null} rowKey={(p) => p.dir} loading={list.loading} error={list.error} onRetry={refreshProjects} cardFooter={projectFooter}
          searchText={(p) => `${p.dir} ${p.path} ${p.files?.project ?? ''} ${p.status} ${(p.files?.selected ?? []).join(' ')} ${composeProjectContainers(p, containerList?.containers ?? []).map((c) => `${c.name} ${c.image} ${c.service}`).join(' ')}`}
          searchPlaceholder="搜索项目 / 文件 / 状态 / 容器" emptyText="未发现 Compose 项目，可重新扫描" />
      </section>
      <Drawer open={quickTarget?.op === 'ps'} title={`服务状态（ps） · ${quickTarget?.dir ?? ''}`} onClose={closeQuick} wide>
        {quickBusy ? <StateBlock kind="loading" message="正在执行真实 Compose 查询…" /> : quickError ? <StateBlock kind="error" message={quickError} onRetry={() => quickTarget && void quickView(quickTarget.dir, quickTarget.op)} /> : quick && <>
          {quick.services.length > 0 && <ul className="timeline-list">{quick.services.map((s, i) => <li key={`${s.name}-${i}`}><strong>{s.name}</strong><span className="mono text-muted">{s.image || '—'}</span><span>{s.status || s.state || '—'}</span></li>)}</ul>}
          <pre className="log-body static-log">{quick.text || (quick.op === 'ps' ? '（无服务记录）' : '（无日志内容）')}</pre>
        </>}
      </Drawer>
      <LogPanel runId={runId} title={runTitle} onDone={finishRun} mount={runMount} />

      <Drawer open={detailDir !== null} title="项目详情" onClose={() => setDetailDir(null)} footer={<button type="button" className="btn btn-primary btn-sm" onClick={() => setDetailDir(null)}>返回项目卡片</button>}>
        {detail.loading ? <StateBlock kind="loading" /> : detail.error ? <StateBlock kind={classifyError(detail.error) ?? 'error'} message={detail.error.message} onRetry={detail.reload} /> : detail.data ? <>
          <DetailSection title="项目信息"><dl>
            <DetailRow label="目录"><Copyable value={detail.data.project.dir} /></DetailRow><DetailRow label="路径"><Copyable value={detail.data.project.path} truncate={30} /></DetailRow>
            <DetailRow label="项目名">{detail.data.project.files?.project || '—'}</DetailRow><DetailRow label="状态"><StatusTag value={detail.data.project.status} /></DetailRow>
            <DetailRow label="服务数">{fmtNum(detail.data.project.services)}（运行 {fmtNum(detail.data.project.running)}/{fmtNum(detail.data.project.total)}）</DetailRow>
            <DetailRow label="最近操作">{detail.data.project.last_op || '—'}</DetailRow><DetailRow label="问题">{detail.data.project.issue || '无'}</DetailRow>
          </dl></DetailSection>
          <DetailSection title="文件组合"><dl>
            <DetailRow label="主文件">{detail.data.project.files?.mains?.join(', ') || '—'}</DetailRow><DetailRow label="override">{detail.data.project.files?.overrides?.join(', ') || '无'}</DetailRow>
            <DetailRow label="已选组合">{detail.data.project.files?.selected?.join(', ') || '未确认'}</DetailRow><DetailRow label="profiles">{detail.data.project.files?.profile?.join(', ') || '（未指定）'}</DetailRow>
          </dl></DetailSection>
          <DetailSection title="服务列表">{serviceRows.length ? <ul className="timeline-list">{serviceRows.map((s, i) => <li key={`${s.name}-${i}`}><strong>{s.name}</strong><span>{s.image || '—'}</span><span>{s.status || s.state || '—'}</span></li>)}</ul> : <StateBlock kind="empty" message="暂无服务信息，可从该项目卡片操作下拉中执行 ps 查询" />}</DetailSection>
        </> : <StateBlock kind="empty" />}
      </Drawer>
      <Drawer open={filesDir !== null} title={`配置与 .env · ${filesDir ?? ''}`} onClose={() => { if (!fileBusy && !restoreBusy) discardDraft(() => { clearEditor(); setFilesDir(null) }) }} wide>
        <div className="callout callout-info">保存 / 恢复<strong>仅配置，未部署</strong>。敏感文件默认隐藏；显式 reveal=1 读取成功后才开放编辑和保存。</div>
        <DetailSection title="项目文件"><DataTable columns={fileColumns} rows={files.data?.files ?? null} rowKey={(f) => f.name} loading={files.loading} error={files.error} onRetry={files.reload} searchText={(f) => f.name} searchPlaceholder="搜索文件名" /></DetailSection>
        <DetailSection title="备份与恢复">
          <div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={backups.loading || restoreBusy} onClick={backups.reload}>刷新备份</button></div>
          {restoreBusy && <div className="callout callout-info">正在恢复配置…</div>}
          {backups.loading ? <StateBlock kind="loading" /> : backups.error ? <StateBlock kind={classifyError(backups.error) ?? 'error'} message={backups.error.message} onRetry={backups.reload} /> : (backups.data?.backups ?? []).length ? <ul className="timeline-list">{(backups.data?.backups ?? []).map((b) => <li key={b}><Copyable value={b} truncate={36} /><button type="button" className="btn btn-secondary btn-xs" disabled={restoreBusy || fileBusy} onClick={() => filesDir && askRestore(filesDir, b)}>恢复配置</button></li>)}</ul> : <StateBlock kind="empty" message="暂无备份（保存配置后自动生成）" />}
        </DetailSection>
      </Drawer>
      <Modal open={editingFile !== null} title={`编辑文件 · ${editingFile ?? ''}`} onClose={closeEditor} wide footer={<>
        <button type="button" className="btn btn-secondary" disabled={fileBusy} onClick={closeEditor}>关闭</button>
        {fileView?.sensitive && <button type="button" className="btn btn-secondary" disabled={fileBusy || dirty} title={dirty ? '先保存当前编辑，再切换敏感内容可见性' : undefined} onClick={() => void toggleReveal()}>{reveal ? '隐藏敏感内容' : '显示敏感内容（reveal=1）'}</button>}
        <button type="button" className="btn btn-primary" disabled={!canSave} onClick={() => void saveFile()}>{fileBusy ? '处理中…' : '保存（仅配置，未部署）'}</button>
      </>}>
        {fileBusy && !fileView ? <StateBlock kind="loading" /> : <>
          <div className="callout callout-warn">{fileView?.sensitive && !reveal ? '敏感内容已隐藏；占位文本只用于展示，保存已禁用。显式显示成功后才能编辑。' : '保存使用 baseHash 做并发校验；未保存编辑会保留，关闭或重新读取前需确认丢弃。'}</div>
          {fileView && <dl className="kv-inline"><div><dt>大小</dt><dd>{fmtBytes(editedMeta?.size ?? fileView.size)}</dd></div><div><dt>修改时间</dt><dd>{fmtTime(editedMeta?.modified ?? fileView.modified)}</dd></div><div><dt>baseHash</dt><dd><Copyable value={baseHash} truncate={20} /></dd></div><div><dt>编辑状态</dt><dd>{dirty ? '有未保存修改' : '与读取 / 保存版本一致'}</dd></div></dl>}
          {conflict && <div className="callout callout-danger"><strong>并发冲突：</strong>{conflict}。输入已保留，请读取最新版本后重新编辑。</div>}
          {fileError && <div className="callout callout-danger">{fileError}</div>}
          <div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={fileBusy} onClick={() => filesDir && editingFile && discardDraft(() => void openFile(filesDir, editingFile, reveal))}>重新读取最新版本</button></div>
          <Field label="文件内容" hint="纯文本；保存不会触发部署" htmlFor="file-content"><textarea id="file-content" className="input mono code-editor" value={content} onChange={(e) => setContent(e.target.value)} disabled={fileBusy || !fileView || (fileView.sensitive && !reveal)} rows={18} spellCheck={false} /></Field>
        </>}
      </Modal>
      <Modal open={cfgDir !== null && cfgFiles !== null} title={`选择文件组合 · ${cfgDir ?? ''}`} onClose={() => { if (!cfgBusy) { setCfgDir(null); setCfgFiles(null) } }} wide footer={<>
        <button type="button" className="btn btn-secondary" disabled={cfgBusy} onClick={() => { setCfgDir(null); setCfgFiles(null) }}>取消</button>
        <button type="button" className="btn btn-primary" disabled={cfgBusy || !(cfgFiles?.mains ?? []).some((m) => (cfgFiles?.selected ?? []).includes(m))} onClick={() => void configure()}>{cfgBusy ? '提交中…' : '保存文件组合（未部署）'}</button>
      </>}>
        <div className="callout callout-warn">至少选择一个主文件；已选顺序就是 Compose -f 顺序（后面的文件覆盖前面的配置）。本步骤只保存组合，不部署。</div>
        {cfgFiles && <div className="form-grid">
          <Field label="项目名" htmlFor="cfg-project"><input id="cfg-project" className="input" disabled={cfgBusy} value={cfgFiles.project} onChange={(e) => setCfgFiles({ ...cfgFiles, project: e.target.value })} /></Field>
          <Field label="profiles（逗号分隔）" hint="留空表示不启用额外 profile" htmlFor="cfg-profile"><input id="cfg-profile" className="input" disabled={cfgBusy} value={(cfgFiles.profile ?? []).join(', ')} onChange={(e) => setCfgFiles({ ...cfgFiles, profile: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} /></Field>
          {[{ title: '主文件', values: cfgFiles.mains ?? [] }, { title: 'override 文件', values: cfgFiles.overrides ?? [] }].map((group) => <div key={group.title} className="form-block full-span"><h4>{group.title}</h4>{group.values.length ? group.values.map((m) => <label key={m} className="check-row"><input type="checkbox" disabled={cfgBusy} checked={(cfgFiles.selected ?? []).includes(m)} onChange={(e) => setCfgFiles({ ...cfgFiles, selected: e.target.checked ? [...(cfgFiles.selected ?? []), m] : (cfgFiles.selected ?? []).filter((x) => x !== m) })} /><span className="mono">{m}</span></label>) : <StateBlock kind="empty" message={`无${group.title}`} />}</div>)}
          <div className="form-block full-span"><h4>已选顺序</h4><p className="mono">{(cfgFiles.selected ?? []).join(' + ') || '（未选择）'}</p></div>
        </div>}
      </Modal>
      <ConfirmDialog spec={confirm} busy={restoreBusy || opBusy} onCancel={() => { setConfirm(null); setConfirmAction(null) }} onConfirm={() => { const a = confirmAction; setConfirm(null); setConfirmAction(null); a?.() }} />
    </div>
  )
}
