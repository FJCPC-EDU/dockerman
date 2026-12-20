import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  api, qs, seg, ApiError,
  type ComposeProject, type ContainerRow, type ContainerStatsResp, type ContainersResp,
  type FileView, type ProjectsResp, type Run, type RunIdResp,
  type SaveFileResp, type SystemResp, type ComposeUpdatesResp as ComposeUpdates,
} from '../api'
import { fmtMemBytes, fmtNum, fmtPercent, fmtTime, notify, shortImage, useInterval, useLoad } from '../lib'
import './enhancements.css'
import './compose-cards.css'
import StatusTag from '../components/StatusTag'
import CopyText from '../components/CopyText'
import { Field, Modal } from '../components/Modal'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import LogPanel from '../components/LogPanel'
import { alignmentProblems, commentLines, indentLines, insertSpaces, type EditRange } from '../compose-editor'
import { containerPortMappings } from './Containers'
import { containerPortLinks } from './port-links'
import StateBlock, { classifyError } from '../components/StateBlock'
import { useComposeLastRuns } from './compose-last-run'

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

const QUICK_OPS = [
  { op: 'edit', label: '编辑' },
  { op: 'delete', label: '删除项目' },
  { op: 'clean', label: '清理' },
  { op: 'up', label: '启动' },
  { op: 'stop', label: '停止' },
  { op: 'update', label: '强制更新' },
] as const
type QuickOp = typeof QUICK_OPS[number]['op']

export default function Compose() {
  const list = useLoad<ProjectsResp>(() => api.get<ProjectsResp>('/api/compose/projects'))
  const [containerList, setContainerList] = useState<ContainersResp | null>(null)
  const [containerError, setContainerError] = useState<ApiError | null>(null)
  const [resources, setResources] = useState<Record<string, ComposeResourceSnapshot>>({})
  const [statsTick, setStatsTick] = useState(0)
  const statsRound = useRef<Promise<void> | null>(null)
  const updates = useLoad<ComposeUpdates>(() => api.get<ComposeUpdates>('/api/compose/updates'))
  useInterval(() => { if (!updates.loading) updates.reload() }, updates.data?.scanning ? 2000 : 20000)
  const lastRuns = useComposeLastRuns()
  const [selfUpdateDir, setSelfUpdateDir] = useState<string | null>(null)
  const [scanBusy, setScanBusy] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [createName, setCreateName] = useState('')
  const [createContent, setCreateContent] = useState('')
  const [createBusy, setCreateBusy] = useState(false)
  const [editingFile, setEditingFile] = useState<string | null>(null)
  const [fileView, setFileView] = useState<FileView | null>(null)
  const [content, setContent] = useState('')
  const [baseHash, setBaseHash] = useState('')
  const [reveal, setReveal] = useState(false)
  const [fileError, setFileError] = useState('')
  const [fileBusy, setFileBusy] = useState(false)
  const [alignMsg, setAlignMsg] = useState('')
  const kChord = useRef(0)
  const [conflict, setConflict] = useState<string | null>(null)
  const fileRequest = useRef(0)
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [confirmAction, setConfirmAction] = useState<(() => void) | null>(null)
  const [busyDirs, setBusyDirs] = useState<Record<string, boolean>>({})
  const [runIds, setRunIds] = useState<Record<string, number>>({})
  const [autoOpenRuns, setAutoOpenRuns] = useState<Record<string, number>>({})
  const [runningFilter, setRunningFilter] = useState<string>('all')
  const alive = useRef(true)
  const opRequest = useRef(0)
  const opRequestByDir = useRef<Record<string, number>>({})
  const busyDirsRef = useRef<Record<string, boolean>>({})
  const projects = [...(list.data?.projects ?? [])].sort((a, b) => Number(b.running > 0) - Number(a.running > 0))
  const byProject = new Map<string, ContainerRow[]>()
  for (const row of containerList?.containers ?? []) {
    const group = byProject.get(row.project)
    if (group) group.push(row)
    else byProject.set(row.project, [row])
  }
  const updatesByDir = new Map(updates.data?.projects.map((u) => [u.dir, u]))
  const filteredProjects = projects.filter((p) => runningFilter === 'all' ? true : runningFilter === 'running' ? (p.running ?? 0) > 0 : (p.running ?? 0) === 0)
  const projectsRef = useRef(projects)
  projectsRef.current = projects
  const dirty = fileView !== null && content !== fileView.content
  const canSave = !!fileView && (!fileView.sensitive || reveal) && !!baseHash && dirty && !fileBusy && !conflict

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; fileRequest.current += 1; opRequest.current += 1 }
  }, [])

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
        if (live) setResources((prev) => Object.fromEntries(rows.filter((c) => names.has(c.project)).map((c) => [c.id, composeResourceSnapshot(c, results[c.id], Date.now() / 1000, prev[c.id])])))
      } catch (e) {
        if (live) {
          setContainerError(e instanceof ApiError ? e : new ApiError(503, e instanceof Error ? e.message : String(e)))
          setResources((prev) => Object.fromEntries(Object.entries(prev).map(([dir, value]) => [dir, { ...value, stale: true }])))
        }
      } finally { if (live) timer = window.setTimeout(start, 3000) }
    }
    const start = async () => { await statsRound.current; if (live) statsRound.current = poll() }
    timer = window.setTimeout(start, 0)
    return () => { live = false; window.clearTimeout(timer) }
  }, [statsTick])

  function refreshProjects() { list.reload(); setStatsTick((t) => t + 1); lastRuns.reload() }
  async function finishProject() {
    setStatsTick((t) => t + 1)
    lastRuns.reload()
    try { list.setData(await api.get<ProjectsResp>('/api/compose/projects')) } catch { /* keep last snapshot */ }
  }
  function clearEditor() {
    fileRequest.current += 1; setEditingFile(null); setFileView(null); setContent(''); setBaseHash(''); setReveal(false); setConflict(null); setFileError(''); setAlignMsg('')
  }

  function setSelection(next: string, anchor: number, caret: number) {
    setContent(next)
    // React commits the controlled value before the next frame; restoring the selection
    // synchronously here would be overwritten by the browser's own caret placement.
    requestAnimationFrame(() => {
      const el = document.getElementById('compose-file-content') as HTMLTextAreaElement | null
      if (!el || el.value !== next) return
      el.focus(); el.setSelectionRange(anchor, caret)
    })
  }

  function applyEdit(range: EditRange) { setSelection(range.text, range.anchor, range.caret) }

  function editorKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    const { selectionStart: start, selectionEnd: end } = e.currentTarget
    const ctrl = e.ctrlKey || e.metaKey
    if (e.key === 'Tab') {
      e.preventDefault()
      if (e.shiftKey) applyEdit(indentLines(content, start, end, true))
      else if (start === end) applyEdit(insertSpaces(content, start, end))
      else applyEdit(indentLines(content, start, end, false))
      return
    }
    if (ctrl && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault(); kChord.current = Date.now(); return
    }
    if (ctrl && !e.shiftKey && !e.altKey && (e.key === 'c' || e.key === 'C') && Date.now() - kChord.current < 2000) {
      e.preventDefault(); kChord.current = 0
      applyEdit(commentLines(content, start, end))
      return
    }
    // Modifier keydowns arrive between the two halves of a chord; they must not cancel it.
    if (e.key === 'Control' || e.key === 'Meta' || e.key === 'Shift' || e.key === 'Alt') return
    kChord.current = 0
  }

  function checkAlignment(value: string) {
    const problems = alignmentProblems(value)
    setAlignMsg(problems.length ? `对齐校验：${problems.slice(0, 4).join('；')}${problems.length > 4 ? ` 等 ${problems.length} 处` : ''}` : '对齐校验通过：无 Tab，缩进均为 2 空格倍数')
  }
  function discardDraft(action: () => void) {
    if (!dirty) { action(); return }
    setConfirm({ title: '放弃未保存的编辑？', objects: [editingFile || '当前配置文件'], impact: '当前输入尚未保存；继续会丢弃编辑内容，磁盘上的配置保持原样。', deletesData: false, confirmLabel: '放弃编辑并继续' })
    setConfirmAction(() => action)
  }
  function closeEditor() { if (!fileBusy) discardDraft(clearEditor) }

  async function createProject() {
    if (createBusy || !createName.trim()) return
    setCreateBusy(true)
    try {
      await api.post('/api/compose/projects', { name: createName.trim(), content: createContent })
      setCreateOpen(false); setCreateName(''); setCreateContent('')
      refreshProjects(); notify('Compose 项目已创建', 'success')
    } catch (e) { notify(e instanceof Error ? e.message : '创建失败', 'error') }
    finally { setCreateBusy(false) }
  }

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
    if (!editingDir || !editingFile || fileBusy || dirty) return
    const id = ++fileRequest.current
    const next = !reveal
    setFileBusy(true); setFileError('')
    try {
      const v = await api.get<FileView>(`/api/compose/projects/${seg(editingDir)}/file${qs({ name: editingFile, reveal: next ? 1 : '' })}`)
      if (id !== fileRequest.current) return
      setFileView(v); setContent(v.content); setBaseHash(v.hash); setReveal(next); setConflict(null)
    } catch (e) { if (id === fileRequest.current) setFileError(e instanceof Error ? e.message : '读取失败') }
    finally { if (id === fileRequest.current) setFileBusy(false) }
  }
  const [editingDir, setEditingDir] = useState<string | null>(null)
  function startEdit(p: ComposeProject) {
    const name = p.files?.selected?.find(Boolean) || p.files?.mains?.[0] || 'docker-compose.yml'
    discardDraft(() => { setEditingDir(p.dir); void openFile(p.dir, name) })
  }

  async function saveFile() {
    if (!canSave || !editingDir || !editingFile) return
    const id = ++fileRequest.current
    const savedContent = content
    setFileBusy(true); setFileError(''); setConflict(null)
    try {
      const r = await api.put<SaveFileResp>(`/api/compose/projects/${seg(editingDir)}/file`, { name: editingFile, content: savedContent, baseHash })
      if (id !== fileRequest.current) return
      setBaseHash(r.hash); setFileView((v) => v ? { ...v, hash: r.hash, content: savedContent } : v)
      list.reload()
      checkAlignment(savedContent)
      notify(`仅保存配置，未部署${r.backup ? `（备份：${r.backup}）` : ''}；如需生效请另行部署`, 'success')
    } catch (e) {
      if (id !== fileRequest.current) return
      const msg = e instanceof Error ? e.message : '保存失败'
      if (e instanceof ApiError && e.status === 409) setConflict(msg)
      setFileError(`${msg}；当前编辑内容已保留`)
    } finally { if (id === fileRequest.current) setFileBusy(false) }
  }

  async function readUpdateTarget(dir: string): Promise<boolean> {
    const [containers, system] = await Promise.all([
      api.get<ContainersResp>('/api/containers'),
      api.get<SystemResp>('/api/system'),
    ])
    if (!alive.current) return false
    if (!containers.connected || containers.error) throw new Error(containers.error || 'Docker 未连接，项目归属尚未确认')
    const project = projectsRef.current.find((p) => p.dir === dir)
    if (project && isSelfProject(project, containers.containers ?? [], system.self_update?.container_id ?? '')) {
      setSelfUpdateDir(dir)
      notify('此项目包含 DockerMan 自身，请使用右上角账户面板的「更新 DockerMan」入口', 'warning')
      return false
    }
    return true
  }

  async function op(dir: string, operation: string, label: string) {
    if (busyDirsRef.current[dir]) return
    const id = ++opRequest.current
    opRequestByDir.current[dir] = id
    busyDirsRef.current[dir] = true
    setBusyDirs((prev) => ({ ...prev, [dir]: true }))
    try {
      if (operation === 'update' && !await readUpdateTarget(dir)) return
      if (id !== opRequestByDir.current[dir] || !alive.current) return
      const r = await api.post<RunIdResp>(`/api/compose/projects/${seg(dir)}/op`, { op: operation, tail: 200, confirm: operation === 'delete' || operation === 'clean' })
      if (id !== opRequestByDir.current[dir] || !alive.current) return
      if (!Number.isSafeInteger(r?.run_id) || r.run_id <= 0) throw new Error('操作提交回执缺少有效 run_id，请刷新列表确认实际状态')
      lastRuns.setLatest(dir, r.run_id)
      setRunIds((prev) => ({ ...prev, [dir]: r.run_id }))
      setAutoOpenRuns((prev) => ({ ...prev, [dir]: r.run_id }))
      notify(`已提交「${label}」，执行 ID ${r.run_id}`, 'info')
    } catch (e) { if (id === opRequestByDir.current[dir] && alive.current) notify(e instanceof Error ? e.message : '操作提交失败', 'error') }
    finally {
      if (id === opRequestByDir.current[dir]) {
        delete busyDirsRef.current[dir]
        if (alive.current) setBusyDirs((prev) => { const next = { ...prev }; delete next[dir]; return next })
      }
    }
  }

  function askOp(p: ComposeProject, action: QuickOp) {
    const self = isSelfProject(p, containerList?.containers ?? [])
    if (self && action !== 'edit') { notify('DockerMan 自身项目请使用账户面板的更新入口；其它操作已禁用', 'warning'); return }
    if (action === 'edit') { startEdit(p); return }
    const label = QUICK_OPS.find((o) => o.op === action)?.label || action
    if (action === 'delete') {
      setConfirm({ title: '彻底删除 Compose 项目', objects: [`项目 ${p.files?.project || p.dir}`, '项目容器、网络、声明卷、匿名卷和项目镜像', p.path || p.dir], impact: '执行 Compose down --rmi all --volumes --remove-orphans，并删除项目目录及其配置。bind mount 指向的宿主机数据目录保留。', deletesData: true, confirmLabel: '彻底删除项目', extra: '项目配置和命名卷会永久删除；请确认重要数据已备份。' })
      setConfirmAction(() => () => void op(p.dir, 'delete', label))
      return
    }
    if (action === 'clean') {
      setConfirm({ title: '清理项目镜像与数据卷', objects: [`项目 ${p.files?.project || p.dir}`, '项目声明的数据卷、匿名卷和服务镜像'], impact: '停止并移除项目容器和网络，删除 Compose 声明卷及该项目镜像；项目目录、Compose 配置及宿主机 bind mount 数据保留。', deletesData: true, confirmLabel: '确认清理', extra: '卷内数据会删除；后续启动需重新拉取镜像并创建空卷。' })
      setConfirmAction(() => () => void op(p.dir, 'clean', label))
      return
    }
    void op(p.dir, action, label)
  }

  function containerBranch(c: ContainerRow) {
    const snapshot = resources[c.id]?.key === JSON.stringify([c.id, c.state]) ? resources[c.id] : null
    const sample = snapshot?.sample
    const stale = !!sample && (!!containerError || snapshot?.stale)
    // 内存只展示使用量，限额不再显示；限额缺失不算“部分指标未知”。
    const unknown = sample && Object.entries(sample).some(([key, value]) => key !== 'available' && key !== 'error' && key !== 'mem_limit' && (typeof value !== 'number' || !Number.isFinite(value) || value < 0))
    const state = containerError ? '归属暂不可用' : c.state !== 'running' ? '非运行中 · 暂不可用' : snapshot?.error ? `采样失败：${snapshot.error}` : !sample || snapshot?.stale ? '等待采样' : unknown ? '部分指标未知' : ''
    const ports = containerPortMappings(c.ports ?? [])
    const portLinks = new Map(containerPortLinks(c.ports ?? []).map((link) => [link.label, link.url]))
    return <div key={c.id} className="compose-container" data-container-id={c.id}>
      <div className="compose-container-head"><CopyText value={c.name} className="compose-container-name" />{c.service && c.service !== c.name ? <span className="compose-container-service">服务 {c.service}</span> : null}{c.protected && <span className="tag tag-warning">DockerMan 自身 · 受保护</span>}</div>
      <dl className="compose-container-info">
        <div className="compose-image-field"><dt>镜像</dt><dd className="mono"><CopyText value={c.image} display={shortImage(c.image)} mono title={c.image} /></dd></div>
        <div><dt>容器 ID</dt><dd className="mono"><CopyText value={c.id} display={c.short_id || c.id} mono /></dd></div>
        <div><dt>端口映射</dt><dd className="mono compose-port-list">{ports.length ? ports.map((port) => portLinks.has(port) ? <a key={port} className="port-link" href={portLinks.get(port)} target="_blank" rel="noreferrer">{port}</a> : <span key={port}>{port}</span>) : '—'}</dd></div>
        <div className="compose-resource-pair">
          <span className="compose-resource-pill" title="CPU 使用率，多核可超过 100%">CPU <strong>{fmtPercent(sample?.cpu_percent, 2)}</strong></span>
          <span className="compose-resource-pill" title="内存使用量">内存 <strong className="compose-memory-usage">{fmtMemBytes(sample?.mem_bytes)}</strong></span>
        </div>
        <div><dt>创建时间</dt><dd>{fmtTime(c.created)}</dd></div>
      </dl>
      <div className={`compose-resource-state ${containerError || snapshot?.error ? 'text-danger' : 'text-muted'}`} title={`${containerError?.message || state}${snapshot?.sampledAt ? ` · ${fmtTime(snapshot.sampledAt)}` : ''}`}>{stale ? '旧快照' : ''}{stale && state ? ' · ' : ''}{state}</div>
    </div>
  }

  function projectCard(p: ComposeProject) {
    const rows = byProject.get(p.files?.project || p.dir) ?? []
    const self = rows.some((c) => c.protected)
    const update = updatesByDir.get(p.dir)
    const unknown = !!update?.error || update?.update_available === null || !!update?.images?.some((i) => i.status === 'unknown')
    const updateAvailable = hasComposeUpdate(update)
    const busy = !!busyDirs[p.dir] || scanBusy || confirm !== null
    const lastRunId = runIds[p.dir] ?? lastRuns.byDir[p.dir] ?? null
    return <article className="compose-project-card" key={p.dir}>
      <div className="compose-project-head">
        <div className="compose-project-title">
          <strong>{p.files?.project || p.dir}</strong>
          <StatusTag value={p.status} />
          {updateAvailable ? <span className="tag tag-warning update-tag" title={typeof update?.error === 'string' ? update.error : '镜像检查发现新版本；点右侧「强制更新」重新拉取并重建'}>有更新</span> : !update ? <span className="tag tag-muted update-tag">未扫描</span> : unknown ? <span className="tag tag-warning update-tag" title={typeof update?.error === 'string' ? update.error : '更新检查结果未知，不能据此判断有更新'}>检查未知</span> : <span className="tag tag-muted update-tag" title="镜像检查未发现新版本；需要重新拉取请点右侧「强制更新」">已是最新</span>}
          {self && <span className="tag tag-warning">DockerMan 自身</span>}
        </div>
        <div className="compose-card-actions" role="group" aria-label={`${p.files?.project || p.dir} 操作`}>
          {QUICK_OPS.map((o) => <button key={o.op} type="button" className={`btn btn-xs ${o.op === 'delete' || o.op === 'clean' ? 'btn-danger' : o.op === 'update' ? 'btn-primary' : 'btn-secondary'}`} disabled={busy || (o.op !== 'edit' && self)} title={self && o.op !== 'edit' ? 'DockerMan 自身项目已禁用' : undefined} onClick={() => askOp(p, o.op)}>{o.label}</button>)}
        </div>
      </div>
      <div className="compose-project-meta"><CopyText value={p.path || p.dir} className="compose-path" mono /> <span className="text-muted small">服务 {fmtNum(p.running)}/{fmtNum(p.total)} · 最近操作 {p.last_op || '—'}</span></div>
      <div className="compose-containers">
        <details open className="compose-container-group"><summary>容器 <span className="text-muted">({containerList ? rows.length : '…'})</span></summary>
          {containerError && <p className="text-danger small">归属暂不可用：{containerError.message}；保留上次容器列表。</p>}
          {rows.length ? rows.map(containerBranch) : <p className="text-muted small">{!containerList ? '正在读取项目容器…' : '此项目暂无容器'}</p>}
        </details>
      </div>
      <div className="compose-console-grid">
        <ProjectConsole dir={p.dir} title={p.files?.project || p.dir} lastRunId={lastRunId} trigger={autoOpenRuns[p.dir] ?? null} onFinish={() => void finishProject()} />
        <ProjectLogs dir={p.dir} title={p.files?.project || p.dir} />
      </div>
    </article>
  }

  return (
    <div className="page-body compose-page">
      <div className="page-head">
        <div><h1>Compose 项目</h1><p className="text-muted">项目根目录：<CopyText value={list.data?.root ?? '—'} mono />。保存配置 ≠ 部署；删除会彻底移除项目目录与运行资源；清理仅移除项目镜像和数据卷并保留配置目录。</p></div>
        <div className="head-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}>新建项目</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={list.loading || scanBusy} onClick={refreshProjects}>刷新列表</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={scanBusy || list.loading} onClick={() => void scan()}>{scanBusy ? '扫描中…' : '重新扫描'}</button>
        </div>
      </div>
      <div className="callout callout-info scan-summary" role="status"><span>{updates.data?.scanning ? '镜像检查进行中…' : '更新提示来自镜像检查'} · 上次 {fmtTime(updates.data?.last_scan_at)} · 下次 {fmtTime(updates.data?.next_scan_at)}</span><button type="button" className="link-btn" disabled={updates.loading} onClick={updates.reload}>刷新更新状态</button></div>
      {updates.error && <div className="callout callout-warn">更新提示读取失败：{updates.error.message}；已有标签为上次快照，不代表当前检查结果。</div>}
      {selfUpdateDir && <div className="callout callout-warn" role="status">项目「{selfUpdateDir}」包含 DockerMan 自身。请点击右上角账户 →「更新 DockerMan」。</div>}
      {containerError && <div className="callout callout-warn" role="status">容器列表读取失败：{containerError.message}；保留上次归属及各容器旧快照，自动重试。</div>}
      <section className="card-section">
        <div className="page-head"><h2>项目列表</h2><div className="segmented" role="group" aria-label="按运行状态筛选项目">
          {[['all', `全部 ${projects.length}`], ['running', `运行中 ${projects.filter((p) => (p.running ?? 0) > 0).length}`], ['stopped', `已停止 ${projects.filter((p) => (p.running ?? 0) === 0).length}`]].map(([value, label]) => <button key={value} type="button" className={`segmented-item${runningFilter === value ? ' is-active' : ''}`} aria-pressed={runningFilter === value} onClick={() => setRunningFilter(value)}>{label}</button>)}
        </div></div>
        {list.error ? <StateBlock kind={classifyError(list.error) ?? 'error'} message={list.error.message} onRetry={refreshProjects} /> : list.loading && !list.data ? <StateBlock kind="loading" /> : filteredProjects.length ? <div className="compose-project-list">{filteredProjects.map(projectCard)}</div> : <StateBlock kind="empty" message={projects.length ? '当前筛选下没有项目，切换到「全部」查看' : '未发现 Compose 项目，可重新扫描'} />}
      </section>
      <Modal open={createOpen} title="新建 Compose 项目" onClose={() => { if (!createBusy) setCreateOpen(false) }} footer={<>
        <button type="button" className="btn btn-secondary" disabled={createBusy} onClick={() => setCreateOpen(false)}>取消</button>
        <button type="button" className="btn btn-primary" disabled={createBusy || !createName.trim()} onClick={() => void createProject()}>{createBusy ? '创建中…' : '创建项目'}</button>
      </>}>
        <Field label="项目名" hint="根目录下一级目录名；仅字母、数字、下划线、连字符，最长 64 位" htmlFor="compose-project-name"><input id="compose-project-name" className="input" value={createName} onChange={(e) => setCreateName(e.target.value)} autoFocus /></Field>
        <Field label="Compose 内容" hint="留空时创建 nginx:alpine 空白服务模板；创建后可编辑" htmlFor="compose-project-content"><textarea id="compose-project-content" className="input mono code-editor" rows={12} value={createContent} onChange={(e) => setCreateContent(e.target.value)} spellCheck={false} placeholder={'services:\n  app:\n    image: nginx:alpine'} /></Field>
      </Modal>
      <Modal open={editingFile !== null} title={`编辑文件 · ${editingFile ?? ''}`}  onClose={closeEditor} wide footer={<>
        <button type="button" className="btn btn-secondary" disabled={fileBusy} onClick={closeEditor}>关闭</button>
        {fileView?.sensitive && <button type="button" className="btn btn-secondary" disabled={fileBusy || dirty} title={dirty ? '先保存当前编辑，再切换敏感内容可见性' : undefined} onClick={() => void toggleReveal()}>{reveal ? '隐藏敏感内容' : '显示敏感内容（reveal=1）'}</button>}
        <button type="button" className="btn btn-primary" disabled={!canSave} onClick={() => void saveFile()}>{fileBusy ? '处理中…' : '保存（仅配置，未部署）'}</button>
      </>}>
        {fileBusy && !fileView ? <StateBlock kind="loading" /> : <>
          <div className="callout callout-warn">{fileView?.sensitive && !reveal ? '敏感内容已隐藏；占位文本只用于展示，保存已禁用。' : '保存使用 baseHash 做并发校验；未保存编辑会保留。'}</div>
          {conflict && <div className="callout callout-danger"><strong>并发冲突：</strong>{conflict}。输入已保留。</div>}
          {fileError && <div className="callout callout-danger">{fileError}</div>}
          <Field label="文件内容" hint="纯文本；保存不会触发部署；Tab 缩进 2 空格，Shift+Tab 反缩进，Ctrl+K+C 注释/取消注释" htmlFor="compose-file-content"><textarea id="compose-file-content" className="input mono code-editor" value={content} onChange={(e) => setContent(e.target.value)} onKeyDown={editorKeyDown} disabled={fileBusy || !fileView || (fileView.sensitive && !reveal)} rows={18} spellCheck={false} /></Field>
          <div className="editor-bar">
            <span className="text-muted small">Tab 缩进 2 空格 · Shift+Tab 反缩进 · Ctrl+K+C 注释选中行（再按一次取消）</span>
            <button type="button" className="btn btn-secondary btn-xs" disabled={!fileView} onClick={() => checkAlignment(content)}>对齐校验</button>
          </div>
          {alignMsg && <div className={`callout ${alignMsg.startsWith('对齐校验通过') ? 'callout-info' : 'callout-warn'}`} role="status">{alignMsg}</div>}
        </>}
      </Modal>
      <ConfirmDialog spec={confirm} busy={Object.values(busyDirs).some(Boolean)} onCancel={() => { setConfirm(null); setConfirmAction(null) }} onConfirm={() => { const a = confirmAction; setConfirm(null); setConfirmAction(null); a?.() }} />
    </div>
  )
}



function ProjectConsole({ dir, title, lastRunId, trigger, onFinish }: { dir: string; title: string; lastRunId: number | null; trigger: number | null; onFinish: () => void }) {
  const [mount, setMount] = useState<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => { if (trigger !== null) setOpen(true) }, [trigger])
  return <section className="compose-console-column" aria-label={`${dir} 执行窗`}>
    <details className="compose-log-details compose-run-details" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="compose-console-head"><span>执行窗</span>{lastRunId ? <span className="text-muted small">执行 ID {lastRunId}</span> : <span className="text-muted small">暂无执行记录</span>}</summary>
      <div className="compose-run-slot" ref={setMount} />
      {lastRunId !== null && mount && <LogPanel runId={lastRunId} title={`执行 · ${title}`} compact onDone={onFinish} mount={mount} />}
    </details>
  </section>
}

function ProjectLogs({ dir, title }: { dir: string; title: string }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const req = useRef(0)
  async function load() {
    const id = ++req.current
    setBusy(true); setError('')
    try { const r = await api.get<{ text: string }>(`/api/compose/projects/${seg(dir)}/logs${qs({ tail: 200 })}`); if (id === req.current) setText(r.text || '（无日志内容）') }
    catch (e) { if (id === req.current) setError(e instanceof Error ? e.message : '读取失败') }
    finally { if (id === req.current) setBusy(false) }
  }
  return <section className="compose-console-column" aria-label={`${title} 日志窗`}>
    <details className="compose-log-details" open={open} onToggle={(e) => { const next = (e.currentTarget as HTMLDetailsElement).open; setOpen(next); if (next && !text) void load() }}>
      <summary className="compose-console-head"><span>日志窗</span><span className="text-muted small">最近 200 行</span></summary>
      <div className="compose-project-logs">{busy ? <StateBlock kind="loading" message="正在读取真实 Compose 日志…" /> : error ? <StateBlock kind="error" message={error} onRetry={() => void load()} /> : <pre className="log-body">{text || '（展开以读取日志）'}</pre>}</div>
    </details>
  </section>
}
