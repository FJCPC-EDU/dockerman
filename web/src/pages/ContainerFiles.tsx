import { useMemo, useRef, useState } from 'react'
import {
  api, qs, seg, getCsrf, ApiError,
  type ContainerFilesResp, type ContainerFileEntry, type ContainerFileResp, type ContainersResp,
} from '../api'
import { fmtBytes, fmtTime, notify, useLoad } from '../lib'
import StateBlock, { classifyError } from '../components/StateBlock'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import { Field, Modal } from '../components/Modal'
import { containerStateLabel } from './container-state'
import './container-tools.css'

function joinPath(base: string, name: string): string {
  return `${base.replace(/\/+$/, '')}/${name}`.replace(/\/{2,}/g, '/')
}
function parentPath(path: string): string {
  const clean = path.replace(/\/+$/, '') || '/'
  const i = clean.lastIndexOf('/')
  return i <= 0 ? '/' : clean.slice(0, i)
}
function toBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(out)
}
function fromBase64(text: string): Uint8Array {
  const raw = atob(text)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}
function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes]))
  const a = document.createElement('a')
  a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function ContainerFiles() {
  const list = useLoad<ContainersResp>(() => api.get<ContainersResp>('/api/containers'))
  const [selected, setSelected] = useState('')
  const containers = list.data?.containers ?? []
  const current = containers.find((c) => c.id === selected) ?? containers[0]
  const listError = list.error ?? (list.data && (!list.data.connected || list.data.error) ? new ApiError(503, list.data.error || 'Docker 未连接') : null)

  return <div className="page-body container-tools">
    <div className="page-head"><div><h1>文件管理</h1><p className="text-muted">选择容器后管理其文件系统；写入与删除会直接改动容器可写层。</p></div></div>
    <div className="container-tools-layout">
      <aside className="container-sidebar" aria-label="容器列表">
        <div className="container-sidebar-head"><strong>容器</strong><span className="text-muted small">{containers.length}</span></div>
        {listError ? <StateBlock kind={classifyError(listError) ?? 'error'} message={listError.message} onRetry={list.reload} /> : list.loading ? <StateBlock kind="loading" /> : containers.length === 0 ? <StateBlock kind="empty" message="暂无容器" /> : <ul>{containers.map((c) => <li key={c.id}>
          <button type="button" className={`container-sidebar-item ${current?.id === c.id ? 'active' : ''}`} onClick={() => setSelected(c.id)}>
            <span className={`state-dot state-${c.state}`} aria-hidden="true" />
            <span className="container-sidebar-name"><strong>{c.name}</strong><span className="text-muted small">{c.image}</span></span>
            <span className="tag tag-muted">{containerStateLabel(c.state)}</span>
          </button>
        </li>)}</ul>}
      </aside>
      <FileBrowser key={current?.id} current={current} />
    </div>
  </div>
}

function FileBrowser({ current }: { current?: ContainersResp['containers'][number] }) {
  const [activePath, setPath] = useState('/')
  const activeId = current?.id ?? ''
  const files = useLoad<ContainerFilesResp>(
    () => activeId ? api.get<ContainerFilesResp>(`/api/containers/${seg(activeId)}/files${qs({ path: activePath })}`) : Promise.resolve({ path: activePath, entries: [] }),
    [activeId, activePath],
  )
  const [filter, setFilter] = useState('')
  const [edit, setEdit] = useState<{ path: string; name: string; text: string; binary: boolean; size: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [mkdir, setMkdir] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const confirmAction = useRef<(() => void) | null>(null)
  const uploadRef = useRef<HTMLInputElement | null>(null)

  const entries = useMemo(() => {
    const rows = [...(files.data?.entries ?? [])]
    rows.sort((a, b) => (a.kind === 'dir' ? 0 : 1) - (b.kind === 'dir' ? 0 : 1) || a.name.localeCompare(b.name))
    const q = filter.trim().toLowerCase()
    return q ? rows.filter((e) => e.name.toLowerCase().includes(q)) : rows
  }, [files.data, filter])

  function enter(e: ContainerFileEntry) {
    if (e.kind !== 'dir') return
    setPath(e.path); setFilter('')
  }
  function up() { setPath(parentPath(activePath)); setFilter('') }

  async function openEntry(e: ContainerFileEntry) {
    if (!activeId || e.kind === 'dir') return
    setBusy(true); setError('')
    try {
      const r = await api.get<ContainerFileResp>(`/api/containers/${seg(activeId)}/file${qs({ path: e.path })}`)
      if (r.binary) { download(r.name, fromBase64(r.content_base64)); notify('二进制文件已下载', 'success'); return }
      const text = new TextDecoder().decode(fromBase64(r.content_base64))
      setEdit({ path: r.path, name: r.name, text, binary: false, size: r.size })
    } catch (err) { setError(err instanceof Error ? err.message : '读取失败') }
    finally { setBusy(false) }
  }

  async function save() {
    if (!edit || !activeId || current?.protected) return
    setBusy(true); setError('')
    try {
      const bytes = new TextEncoder().encode(edit.text)
      await api.put(`/api/containers/${seg(activeId)}/file`, { path: edit.path, content_base64: toBase64(bytes) })
      notify(`已写入 ${edit.name}（${fmtBytes(bytes.byteLength)}）`, 'success')
      setEdit(null); files.reload()
    } catch (err) { setError(err instanceof Error ? err.message : '写入失败') }
    finally { setBusy(false) }
  }

  async function upload(file: File) {
    if (!activeId || !file || current?.protected) return
    setBusy(true); setError('')
    try {
      const target = joinPath(activePath, file.name)
      const form = new FormData(); form.set('path', target); form.set('file', file, file.name)
      const started = performance.now()
      const response = await fetch(`/api/containers/${seg(activeId)}/file`, { method: 'PUT', credentials: 'same-origin', headers: { 'X-CSRF-Token': getCsrf(), 'X-File-Size': String(file.size) }, body: form })
      if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.error || `上传失败（HTTP ${response.status}）`) }
      notify(`已上传 ${target} · ${fmtBytes(file.size)} · ${((performance.now() - started) / 1000).toFixed(1)} 秒`, 'success'); files.reload()
    } catch (err) { setError(err instanceof Error ? err.message : '上传失败') }
    finally { setBusy(false); if (uploadRef.current) uploadRef.current.value = '' }
  }

  async function createDir() {
    if (!activeId || !mkdir?.trim() || current?.protected) return
    setBusy(true); setError('')
    try {
      await api.post(`/api/containers/${seg(activeId)}/files/mkdir`, { path: joinPath(activePath, mkdir.trim()) })
      notify('目录已创建', 'success'); setMkdir(null); files.reload()
    } catch (err) { setError(err instanceof Error ? err.message : '创建目录失败') }
    finally { setBusy(false) }
  }

  function remove(e: ContainerFileEntry) {
    if (current?.protected) { notify('DockerMan 自身容器受保护，已拒绝删除', 'warning'); return }
    setConfirm({ title: '删除容器内文件', objects: [e.path], impact: '删除后不可恢复；目录会连同内容一起删除。', deletesData: true, confirmLabel: '确认删除' })
    confirmAction.current = () => {
      void (async () => {
        setBusy(true); setError('')
        try { await api.del(`/api/containers/${seg(activeId)}/file${qs({ path: e.path })}`); notify('已删除', 'success'); files.reload() }
        catch (err) { setError(err instanceof Error ? err.message : '删除失败') }
        finally { setBusy(false) }
      })()
    }
  }

  return <>
      <section className="container-tool-main" aria-label="文件浏览">
        <div className="container-tool-bar">
          <button type="button" className="btn btn-secondary btn-sm" disabled={activePath === '/' || !current} onClick={up}>上一级</button>
          <code className="container-path" title={activePath}>{activePath}</code>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!current} onClick={() => files.reload()}>刷新</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!current || busy || current?.protected} onClick={() => setMkdir('')}>新建目录</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={!current || busy || current?.protected} title={current?.protected ? 'DockerMan 自身容器受保护' : undefined} onClick={() => uploadRef.current?.click()}>上传文件</button>
          <input ref={uploadRef} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f) }} />
          <input className="input input-sm container-filter" value={filter} placeholder="筛选名称" onChange={(e) => setFilter(e.target.value)} />
        </div>
        {current?.protected && <div className="callout callout-warn">DockerMan 自身容器受保护：可浏览与查看，写入、上传、新建目录和删除已禁用。</div>}
        {!current ? <StateBlock kind="empty" message="从左侧选择一个容器" /> : error ? <div className="callout callout-danger">{error}</div> : null}
        {files.error ? <StateBlock kind={classifyError(files.error) ?? 'error'} message={files.error.message} onRetry={files.reload} /> : files.loading ? <StateBlock kind="loading" message="正在读取容器文件…" /> : current ? <div className="table-scroll container-file-scroll" tabIndex={0} role="region" aria-label="容器文件列表">
          <table className="table container-file-table">
          <thead><tr><th>名称</th><th>类型</th><th>大小</th><th>权限</th><th>修改时间</th><th>操作</th></tr></thead>
          <tbody>{entries.map((e) => <tr key={e.path}>
            <td><button type="button" className="link-btn file-name" onClick={() => e.kind === 'dir' ? enter(e) : void openEntry(e)}>{e.kind === 'dir' ? '📁 ' : e.kind === 'symlink' ? '🔗 ' : ''}{e.name}</button></td>
            <td>{e.kind === 'dir' ? '目录' : e.kind === 'symlink' ? `链接 → ${e.link_target || '?'}` : '文件'}</td>
            <td>{e.kind === 'dir' ? '—' : fmtBytes(e.size)}</td>
            <td className="mono">{e.mode}</td>
            <td>{fmtTime(e.modified)}</td>
            <td className="file-actions">
              {e.kind !== 'dir' && <button type="button" className="btn btn-xs btn-secondary" disabled={busy} onClick={() => void openEntry(e)}>查看</button>}
              <button type="button" className="btn btn-xs btn-danger" disabled={busy || current?.protected} title={current?.protected ? 'DockerMan 自身容器受保护' : undefined} onClick={() => remove(e)}>删除</button>
            </td>
          </tr>)}{entries.length === 0 && <tr><td colSpan={6} className="text-muted">此目录为空</td></tr>}</tbody>
          </table>
        </div> : null}
      </section>
    <Modal open={edit !== null} title={`编辑 · ${edit?.name ?? ''}`} onClose={() => { if (!busy) setEdit(null) }} wide footer={<>
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setEdit(null)}>关闭</button>
      <button type="button" className="btn btn-primary" disabled={busy || !edit || current?.protected} title={current?.protected ? 'DockerMan 自身容器受保护' : undefined} onClick={() => void save()}>{busy ? '写入中…' : current?.protected ? '受保护，不可写入' : '保存到容器'}</button>
    </>}>
      {error && <div className="callout callout-danger">{error}</div>}
      <Field label="文件内容" hint={`${edit?.path ?? ''} · ${fmtBytes(edit?.size ?? 0)} · 纯文本`} htmlFor="container-file-text"><textarea id="container-file-text" className="input mono code-editor" rows={18} value={edit?.text ?? ''} onChange={(e) => setEdit((v) => v ? { ...v, text: e.target.value } : v)} spellCheck={false} /></Field>
    </Modal>
    <Modal open={mkdir !== null} title="新建目录" onClose={() => { if (!busy) setMkdir(null) }} footer={<>
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setMkdir(null)}>取消</button>
      <button type="button" className="btn btn-primary" disabled={busy || !mkdir?.trim()} onClick={() => void createDir()}>创建</button>
    </>}>
      <Field label="目录名" hint={`将创建在 ${activePath}`} htmlFor="container-dir-name"><input id="container-dir-name" className="input" value={mkdir ?? ''} onChange={(e) => setMkdir(e.target.value)} autoFocus /></Field>
    </Modal>
    <ConfirmDialog spec={confirm} busy={busy} onCancel={() => { setConfirm(null); confirmAction.current = null }} onConfirm={() => { const a = confirmAction.current; setConfirm(null); confirmAction.current = null; a?.() }} />
  </>
}