import { useEffect, useState } from 'react'
import {
  api, qs, seg, ApiError, type BackupsResp, type ComposeFileMeta, type ComposeFiles,
  type ComposeLogsResp, type ComposeProject, type FileView, type FilesResp, type OkResp,
  type ProjectDetailResp, type ProjectsResp, type Run, type RunIdResp, type SaveFileResp,
} from '../api'
import { fmtBytes, fmtTime, notify, useLoad } from '../lib'
import DataTable, { type Column } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import Drawer, { DetailRow, DetailSection } from '../components/Drawer'
import { Field, Modal } from '../components/Modal'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import LogPanel from '../components/LogPanel'
import StateBlock, { classifyError } from '../components/StateBlock'

const OPS: Array<{ op: string; label: string; danger?: boolean; hint?: string }> = [
  { op: 'config', label: '校验' },
  { op: 'up', label: '部署 up -d' },
  { op: 'start', label: '启动' },
  { op: 'stop', label: '停止' },
  { op: 'restart', label: '重启' },
  { op: 'pull', label: '拉取镜像' },
  { op: 'update', label: '更新（先 pull 再 up -d）' },
  { op: 'down', label: '移除 down', danger: true, hint: '仅停止并移除容器/网络，默认保留卷，不删项目目录' },
  { op: 'ps', label: '查看服务' },
  { op: 'logs', label: '查看日志' },
]

export default function Compose() {
  const list = useLoad<ProjectsResp>(() => api.get<ProjectsResp>('/api/compose/projects'))
  const [scanBusy, setScanBusy] = useState(false)
  const [detailDir, setDetailDir] = useState<string | null>(null)
  const [detail, setDetail] = useState<ProjectDetailResp | null>(null)
  const [detailError, setDetailError] = useState<ApiError | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const [filesDir, setFilesDir] = useState<string | null>(null)
  const [files, setFiles] = useState<ComposeFileMeta[]>([])
  const [filesError, setFilesError] = useState<ApiError | null>(null)
  const [filesLoading, setFilesLoading] = useState(false)
  const [editingFile, setEditingFile] = useState<string | null>(null)
  const [fileView, setFileView] = useState<FileView | null>(null)
  const [content, setContent] = useState('')
  const [baseHash, setBaseHash] = useState('')
  const [reveal, setReveal] = useState(false)
  const [fileError, setFileError] = useState('')
  const [fileBusy, setFileBusy] = useState(false)
  const [conflict, setConflict] = useState<string | null>(null)

  const [backupsDir, setBackupsDir] = useState<string | null>(null)
  const [backups, setBackups] = useState<string[]>([])
  const [backupsLoading, setBackupsLoading] = useState(false)
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [confirmAction, setConfirmAction] = useState<(() => void) | null>(null)

  const [cfgDir, setCfgDir] = useState<string | null>(null)
  const [cfgFiles, setCfgFiles] = useState<ComposeFiles | null>(null)
  const [cfgBusy, setCfgBusy] = useState(false)

  const [runId, setRunId] = useState<number | null>(null)
  const [runTitle, setRunTitle] = useState('执行日志')
  const [psText, setPsText] = useState<string | null>(null)
  const [logText, setLogText] = useState<string | null>(null)

  async function scan() {
    setScanBusy(true)
    try {
      const r = await api.post<ProjectsResp>('/api/compose/scan')
      list.setData(r)
      notify('已重新扫描项目目录', 'success')
    } catch (e) { notify(e instanceof Error ? e.message : '扫描失败', 'error') }
    finally { setScanBusy(false) }
  }

  useEffect(() => {
    if (detailDir === null) { setDetail(null); setDetailError(null); return }
    let alive = true
    setDetailLoading(true)
    api.get<ProjectDetailResp>(`/api/compose/projects/${seg(detailDir)}`)
      .then((d) => { if (alive) { setDetail(d); setDetailError(null); setDetailLoading(false) } })
      .catch((e: unknown) => {
        if (alive) {
          setDetailError(e instanceof ApiError ? e : new ApiError(0, String(e)))
          setDetailLoading(false)
        }
      })
    return () => { alive = false }
  }, [detailDir])

  useEffect(() => {
    if (filesDir === null) return
    let alive = true
    setFilesLoading(true)
    api.get<FilesResp>(`/api/compose/projects/${seg(filesDir)}/files`)
      .then((r) => { if (alive) { setFiles(r.files); setFilesError(null); setFilesLoading(false) } })
      .catch((e: unknown) => {
        if (alive) { setFilesError(e instanceof ApiError ? e : new ApiError(0, String(e))); setFilesLoading(false) }
      })
    return () => { alive = false }
  }, [filesDir])

  async function openFile(dir: string, name: string, sensitive: boolean, show = false) {
    setFilesDir(dir)
    setEditingFile(name)
    setFileView(null)
    setContent('')
    setBaseHash('')
    setReveal(show)
    setFileError('')
    setConflict(null)
    setFileBusy(true)
    try {
      const v = await api.get<FileView>(`/api/compose/projects/${seg(dir)}/file${qs({ name, reveal: show ? 1 : '' })}`)
      setFileView(v)
      setContent(v.content)
      setBaseHash(v.hash)
    } catch (e) {
      setFileError(e instanceof Error ? e.message : '读取文件失败')
    } finally { setFileBusy(false) }
    void sensitive
  }

  async function toggleReveal() {
    if (!filesDir || !editingFile) return
    const next = !reveal
    setReveal(next)
    setFileBusy(true)
    setFileError('')
    try {
      const v = await api.get<FileView>(`/api/compose/projects/${seg(filesDir)}/file${qs({ name: editingFile, reveal: next ? 1 : '' })}`)
      setFileView(v)
      setContent(v.content)
      setBaseHash(v.hash)
      setConflict(null)
    } catch (e) { setFileError(e instanceof Error ? e.message : '读取失败') }
    finally { setFileBusy(false) }
  }

  async function saveFile() {
    if (!filesDir || !editingFile) return
    setFileBusy(true)
    setFileError('')
    setConflict(null)
    try {
      const r = await api.put<SaveFileResp>(`/api/compose/projects/${seg(filesDir)}/file`, {
        name: editingFile, content, baseHash,
      })
      setBaseHash(r.hash)
      notify(`仅保存配置，未部署（备份：${r.backup || '无'}）`, 'success')
      if (filesDir === backupsDir) void loadBackups(filesDir)
    } catch (e) {
      const msg = e instanceof Error ? e.message : '保存失败'
      if (e instanceof ApiError && (e.status === 409 || /hash|冲突|conflict|版本/i.test(msg))) {
        setConflict(msg)
      }
      setFileError(`${msg}；编辑内容已保留，未被覆盖`)
    } finally { setFileBusy(false) }
  }

  async function loadBackups(dir: string) {
    setBackupsDir(dir)
    setBackupsLoading(true)
    try {
      const r = await api.get<BackupsResp>(`/api/compose/projects/${seg(dir)}/backups`)
      setBackups(r.backups)
    } catch (e) { notify(e instanceof Error ? e.message : '备份列表加载失败', 'error') }
    finally { setBackupsLoading(false) }
  }

  function askRestore(dir: string, backup: string) {
    setRestoreTarget(backup)
    setConfirm({
      title: '恢复配置备份',
      objects: [`备份 ${backup}`, `项目目录 ${dir}`],
      impact: '仅恢复配置文件内容（compose / .env 等），不会自动部署、不会重建容器、不会删除目录或数据卷。当前配置将被该备份覆盖。',
      deletesData: false,
      confirmLabel: '仅恢复配置文件',
      extra: '恢复后如需生效，请另行执行「部署 up -d」。',
    })
    setConfirmAction(() => () => void doRestore(dir, backup))
  }

  async function doRestore(dir: string, backup: string) {
    try {
      await api.post<OkResp>(`/api/compose/projects/${seg(dir)}/restore`, { backup })
      notify('已恢复配置文件（仅配置，未部署）', 'success')
      setConfirm(null)
      setRestoreTarget(null)
      void loadBackups(dir)
      if (filesDir === dir && editingFile) void openFile(dir, editingFile, false, reveal)
    } catch (e) { notify(e instanceof Error ? e.message : '恢复失败', 'error') }
  }

  async function configure() {
    if (!cfgDir || !cfgFiles) return
    setCfgBusy(true)
    try {
      await api.post<{ files: ComposeFiles }>(`/api/compose/projects/${seg(cfgDir)}/configure`, cfgFiles)
      notify('文件组合已确认', 'success')
      setCfgDir(null); setCfgFiles(null)
      list.reload()
    } catch (e) { notify(e instanceof Error ? e.message : '确认失败', 'error') }
    finally { setCfgBusy(false) }
  }

  async function op(dir: string, operation: string, label: string) {
    setPsText(null); setLogText(null)
    try {
      const r = await api.post<RunIdResp>(`/api/compose/projects/${seg(dir)}/op`, { op: operation, tail: 200 })
      setRunTitle(`${label} · ${dir}`)
      setRunId(r.run_id)
      notify(`已提交操作「${label}」，任务 ID ${r.run_id}，持续查看日志直到完成`, 'info')
    } catch (e) { notify(e instanceof Error ? e.message : '操作提交失败', 'error') }
  }

  async function quickView(dir: string, operation: 'ps' | 'logs') {
    try {
      if (operation === 'logs') {
        const r = await api.get<ComposeLogsResp>(`/api/compose/projects/${seg(dir)}/logs${qs({ tail: 200 })}`)
        setLogText(r.text || '（无日志内容）')
        setPsText(null)
      } else {
        await op(dir, 'ps', '查看服务')
      }
    } catch (e) { notify(e instanceof Error ? e.message : '读取失败', 'error') }
  }

  const columns: Array<Column<ComposeProject>> = [
    { key: 'dir', title: '项目', render: (p) => <><strong>{p.files?.project || p.dir}</strong><div className="cell-sub"><Copyable value={p.dir} truncate={24} /></div></>, sortValue: (p) => p.dir },
    { key: 'files', title: '文件组合', render: (p) => (
      <div className="cell-stack">
        <span>主文件：{p.files?.mains?.length ? p.files.mains.join(', ') : '—'}</span>
        <span className="text-muted small">已选：{p.files?.selected?.length ? p.files.selected.join(', ') : '未确认'}</span>
        {p.files?.mains?.length > 1 && <span className="tag tag-warning">多主文件 · 需选择组合</span>}
      </div>
    ) },
    { key: 'services', title: '服务数', render: (p) => <span>{p.running}/{p.total} 运行 · 定义 {p.services}</span>, sortValue: (p) => p.services },
    { key: 'status', title: '状态', render: (p) => <StatusTag value={p.status} /> },
    { key: 'last_op', title: '最近操作', render: (p) => p.last_op || '—' },
    { key: 'issue', title: '问题', render: (p) => p.issue ? <span className="text-danger">{p.issue}</span> : <span className="text-muted">无</span> },
    {
      key: 'actions', title: '操作',
      render: (p) => (
        <div className="row-actions wrap" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => setDetailDir(p.dir)}>详情</button>
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => { setFilesDir(p.dir); void loadBackups(p.dir) }}>文件 / 备份</button>
          {p.files?.mains?.length > 1 || p.status === 'needs_selection'
            ? <button type="button" className="btn btn-primary btn-xs" onClick={() => { setCfgDir(p.dir); setCfgFiles({ ...p.files }) }}>选择文件组合</button>
            : null}
        </div>
      ),
    },
  ]

  const fileColumns: Array<Column<ComposeFileMeta>> = [
    { key: 'name', title: '文件名', render: (f) => <Copyable value={f.name} />, sortValue: (f) => f.name },
    { key: 'size', title: '大小', render: (f) => fmtBytes(f.size), sortValue: (f) => f.size },
    { key: 'modified', title: '修改时间', render: (f) => fmtTime(f.modified), sortValue: (f) => f.modified },
    { key: 'sensitive', title: '敏感', render: (f) => f.sensitive ? <span className="tag tag-warning">敏感内容</span> : <span className="text-muted">否</span> },
    { key: 'act', title: '', render: (f) => (
      <button type="button" className="btn btn-secondary btn-xs" onClick={() => filesDir && void openFile(filesDir, f.name, f.sensitive)}>查看 / 编辑</button>
    ) },
  ]

  const currentProject = list.data?.projects.find((p) => p.dir === detailDir)
    ?? list.data?.projects.find((p) => p.dir === filesDir)
    ?? list.data?.projects.find((p) => p.dir === cfgDir)

  return (
    <div className="page-body">
      <div className="page-head">
        <div>
          <h1>Compose 项目</h1>
          <p className="text-muted">
            项目根目录：<Copyable value={list.data?.root ?? '—'} />。保存配置 ≠ 部署；down 默认保留卷、不删除项目目录。
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={list.reload}>刷新列表</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void scan()} disabled={scanBusy}>{scanBusy ? '扫描中…' : '重新扫描'}</button>
        </div>
      </div>

      <section className="card-section">
        <h2>项目列表</h2>
        <DataTable
          columns={columns}
          rows={list.data?.projects ?? null}
          rowKey={(p) => p.dir}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          searchText={(p) => `${p.dir} ${p.path} ${p.files?.project ?? ''} ${p.status} ${p.issue} ${p.last_op} ${(p.files?.selected ?? []).join(' ')}`}
          searchPlaceholder="搜索项目 / 文件 / 状态 / 问题"
          onRowClick={(p) => setDetailDir(p.dir)}
          emptyText="未发现 Compose 项目，可点击「重新扫描」"
        />
      </section>

      {(detailDir !== null || filesDir !== null) && (
        <section className="card-section">
          <h2>项目操作 · {detailDir ?? filesDir}</h2>
          <p className="callout callout-warn">
            所有操作都会提交到后端生成执行记录（run_id），下方日志面板持续轮询直到完成；「移除 down」仅停止并移除容器与网络，<strong>不删除项目目录或数据卷</strong>。
          </p>
          <div className="op-grid">
            {OPS.map((o) => (
              <button
                key={o.op}
                type="button"
                className={`btn ${o.danger ? 'btn-danger' : 'btn-secondary'} btn-sm`}
                title={o.hint}
                onClick={() => {
                  const dir = detailDir ?? filesDir
                  if (!dir) return
                  if (o.op === 'ps' || o.op === 'logs') void quickView(dir, o.op as 'ps' | 'logs')
                  else void op(dir, o.op, o.label)
                }}
              >{o.label}</button>
            ))}
          </div>
          {detail?.services && detail.services.length > 0 && (
            <div className="service-mini">
              <h4>服务状态（来自项目详情）</h4>
              <ul className="timeline-list">
                {detail.services.map((s) => (
                  <li key={s.name}><span>{s.name}</span><span className="mono text-muted">{s.image || '—'}</span><span>{s.status || s.state || '—'}</span></li>
                ))}
              </ul>
            </div>
          )}
          {psText && <pre className="log-body static-log">{psText}</pre>}
          {logText && <pre className="log-body static-log">{logText}</pre>}
          <LogPanel
            runId={runId}
            title={runTitle}
            onDone={(r: Run) => {
              notify(`操作完成：${r.status === 'success' ? '成功' : r.status}${r.error ? ` · ${r.error}` : ''}`, r.status === 'success' ? 'success' : 'error')
              list.reload()
            }}
          />
        </section>
      )}

      <Drawer
        open={detailDir !== null}
        title={currentProject ? `项目详情 · ${currentProject.files?.project || currentProject.dir}` : '项目详情'}
        onClose={() => setDetailDir(null)}
        footer={
          currentProject && <>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setFilesDir(currentProject.dir); void loadBackups(currentProject.dir); setDetailDir(null) }}>查看 / 编辑文件</button>
            {currentProject.files?.mains?.length > 1 && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => { setCfgDir(currentProject.dir); setCfgFiles({ ...currentProject.files }) }}>选择文件组合</button>
            )}
          </>
        }
      >
        {detailLoading && !detail ? <StateBlock kind="loading" /> : detailError && !detail ? (
          <StateBlock kind={classifyError(detailError) ?? 'error'} message={detailError.message} />
        ) : detail ? (
          <>
            <DetailSection title="项目信息">
              <dl>
                <DetailRow label="目录"><Copyable value={detail.project.dir} /></DetailRow>
                <DetailRow label="路径"><Copyable value={detail.project.path} truncate={30} /></DetailRow>
                <DetailRow label="项目名">{detail.project.files?.project || '—'}</DetailRow>
                <DetailRow label="状态"><StatusTag value={detail.project.status} /></DetailRow>
                <DetailRow label="服务数">{detail.project.services}（运行 {detail.project.running}/{detail.project.total}）</DetailRow>
                <DetailRow label="最近操作">{detail.project.last_op || '—'}</DetailRow>
                <DetailRow label="问题">{detail.project.issue || '无'}</DetailRow>
              </dl>
            </DetailSection>
            <DetailSection title="文件组合">
              <dl>
                <DetailRow label="主文件">{detail.project.files?.mains?.join(', ') || '—'}</DetailRow>
                <DetailRow label="override">{detail.project.files?.overrides?.join(', ') || '无'}</DetailRow>
                <DetailRow label="已选组合">{detail.project.files?.selected?.join(', ') || '未确认'}</DetailRow>
                <DetailRow label="profiles">{detail.project.files?.profile?.length ? detail.project.files.profile.join(', ') : '（未指定）'}</DetailRow>
              </dl>
            </DetailSection>
            <DetailSection title="服务列表">
              {detail.services.length === 0 ? <StateBlock kind="empty" message="暂无服务信息" /> : (
                <ul className="timeline-list">
                  {detail.services.map((s) => (
                    <li key={s.name}>
                      <strong>{s.name}</strong>
                      <span className="mono text-muted">{s.image || '—'}</span>
                      <span>{s.status || s.state || '—'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </DetailSection>
          </>
        ) : <StateBlock kind="empty" />}
      </Drawer>

      <Drawer
        open={filesDir !== null}
        title="配置与 .env 文件"
        onClose={() => { setFilesDir(null); setEditingFile(null); setBackupsDir(null); setRestoreTarget(null) }}
        wide
      >
        <div className="callout callout-info">在线保存<strong>仅保存配置，未部署</strong>；如需生效请执行「部署 up -d」。敏感文件默认隐藏内容，需显式点击「显示敏感内容」才会以 reveal=1 读取。</div>
        {filesLoading ? <StateBlock kind="loading" /> : filesError && files.length === 0 ? (
          <StateBlock kind={classifyError(filesError) ?? 'error'} message={filesError.message} />
        ) : (
          <DataTable
            columns={fileColumns}
            rows={files}
            rowKey={(f) => f.name}
            searchText={(f) => f.name}
            searchPlaceholder="搜索文件名"
          />
        )}

        <DetailSection title="备份与恢复">
          <p className="text-muted small">备份仅包含配置文件；恢复<strong>只恢复配置文件</strong>，不部署、不重建容器、不删除目录或卷。</p>
          <div className="head-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => filesDir && void loadBackups(filesDir)} disabled={backupsLoading || !filesDir}>刷新备份</button>
          </div>
          {backupsLoading ? <StateBlock kind="loading" /> : backups.length === 0 ? (
            <StateBlock kind="empty" message="暂无备份（保存配置后会自动生成）" />
          ) : (
            <ul className="timeline-list">
              {backups.map((b) => (
                <li key={b}>
                  <Copyable value={b} truncate={36} />
                  <button type="button" className="btn btn-secondary btn-xs" onClick={() => filesDir && askRestore(filesDir, b)}>恢复配置</button>
                  {restoreTarget === b && <span className="text-muted small">待确认</span>}
                </li>
              ))}
            </ul>
          )}
        </DetailSection>
      </Drawer>

      <Modal
        open={editingFile !== null}
        title={`编辑文件 · ${editingFile ?? ''}`}
        onClose={() => { setEditingFile(null); setConflict(null); setFileError('') }}
        wide
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => { setEditingFile(null); setConflict(null) }}>关闭</button>
            {fileView?.sensitive && (
              <button type="button" className="btn btn-secondary" onClick={() => void toggleReveal()} disabled={fileBusy}>
                {reveal ? '隐藏敏感内容' : '显示敏感内容（reveal=1）'}
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={() => void saveFile()} disabled={fileBusy || !fileView || !!conflict}>
              {fileBusy ? '处理中…' : '保存（仅配置）'}
            </button>
          </>
        }
      >
        {fileBusy && !fileView ? <StateBlock kind="loading" /> : (
          <>
            <div className="callout callout-warn">
              {fileView?.sensitive && !reveal
                ? '该文件含敏感内容，默认隐藏；点击「显示敏感内容」后以 reveal=1 读取明文。保存隐藏文本会覆盖原内容，请先 reveal。'
                : '保存使用 baseHash 做并发冲突校验；校验或冲突失败时编辑内容会被保留，不会覆盖。'}
            </div>
            {fileView && (
              <dl className="kv-inline">
                <div><dt>大小</dt><dd>{fmtBytes(fileView.size)}</dd></div>
                <div><dt>修改时间</dt><dd>{fmtTime(fileView.modified)}</dd></div>
                <div><dt>baseHash</dt><dd><Copyable value={fileView.hash} truncate={20} /></dd></div>
              </dl>
            )}
            {conflict && (
              <div className="callout callout-danger">
                <strong>baseHash 冲突：</strong>{conflict}。请重新读取最新文件后再编辑；当前输入已保留。
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => filesDir && editingFile && void openFile(filesDir, editingFile, !!fileView?.sensitive, reveal)}>重新读取最新版本</button>
              </div>
            )}
            {fileError && <div className="callout callout-danger">{fileError}</div>}
            <Field label="文件内容" hint="纯文本编辑；不会以 HTML 渲染" htmlFor="file-content">
              <textarea
                id="file-content"
                className="input mono code-editor"
                value={content}
                onChange={(e) => setContent(e.target.value)}
                disabled={!!fileView?.sensitive && !reveal}
                rows={18}
                spellCheck={false}
              />
            </Field>
          </>
        )}
      </Modal>

      <Modal
        open={cfgDir !== null && cfgFiles !== null}
        title={`选择文件组合 · ${cfgDir ?? ''}`}
        onClose={() => { setCfgDir(null); setCfgFiles(null) }}
        wide
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => { setCfgDir(null); setCfgFiles(null) }}>取消</button>
            <button type="button" className="btn btn-primary" onClick={() => void configure()} disabled={cfgBusy}>{cfgBusy ? '提交中…' : '确认文件组合'}</button>
          </>
        }
      >
        <div className="callout callout-warn">检测到多个主 compose 文件（或状态为 needs_selection）：必须明确选择本次使用的文件组合，避免后端猜测。</div>
        {cfgFiles && (
          <div className="form-grid">
            <Field label="项目名" htmlFor="cfg-project">
              <input id="cfg-project" className="input" value={cfgFiles.project} onChange={(e) => setCfgFiles({ ...cfgFiles, project: e.target.value })} />
            </Field>
            <Field label="profiles（逗号分隔）" hint="留空表示不启用额外 profile" htmlFor="cfg-profile">
              <input id="cfg-profile" className="input" value={cfgFiles.profile.join(', ')} onChange={(e) => setCfgFiles({ ...cfgFiles, profile: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />
            </Field>
            <div className="form-block full-span">
              <h4>主文件（选择作为基础文件）</h4>
              {cfgFiles.mains.length === 0 ? <StateBlock kind="empty" message="无主文件" /> : cfgFiles.mains.map((m) => (
                <label key={m} className="check-row">
                  <input
                    type="checkbox"
                    checked={cfgFiles.selected.includes(m)}
                    onChange={(e) => setCfgFiles({
                      ...cfgFiles,
                      selected: e.target.checked ? [...cfgFiles.selected, m] : cfgFiles.selected.filter((x) => x !== m),
                    })}
                  />
                  <span className="mono">{m}</span>
                </label>
              ))}
            </div>
            <div className="form-block full-span">
              <h4>override 文件</h4>
              {cfgFiles.overrides.length === 0 ? <StateBlock kind="empty" message="无 override 文件" /> : cfgFiles.overrides.map((m) => (
                <label key={m} className="check-row">
                  <input
                    type="checkbox"
                    checked={cfgFiles.selected.includes(m)}
                    onChange={(e) => setCfgFiles({
                      ...cfgFiles,
                      selected: e.target.checked ? [...cfgFiles.selected, m] : cfgFiles.selected.filter((x) => x !== m),
                    })}
                  />
                  <span className="mono">{m}</span>
                </label>
              ))}
            </div>
            <div className="form-block full-span">
              <h4>当前已选组合</h4>
              <p className="mono">{cfgFiles.selected.length ? cfgFiles.selected.join(' + ') : '（未选择，请至少选一个主文件）'}</p>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        spec={confirm}
        onCancel={() => { setConfirm(null); setRestoreTarget(null); setConfirmAction(null) }}
        onConfirm={() => {
          const a = confirmAction
          setConfirm(null); setConfirmAction(null)
          a?.()
        }}
      />
    </div>
  )
}
