import { useEffect, useMemo, useRef, useState } from 'react'
import { api, getCsrf, qs } from '../api'
import { fmtBytes, notify } from '../lib'
import Icon from '../components/Icon'
import StateBlock from '../components/StateBlock'
import './host-files.css'

type Entry = { name: string; path: string; is_dir: boolean; size: number }
type Listing = { root: string; path: string; entries: Entry[] }
type SortKey = 'name' | 'size' | 'type'

function parentPath(path: string) {
  const clean = path.replace(/\/+$/, '')
  const index = clean.lastIndexOf('/')
  return index < 0 ? '' : clean.slice(0, index)
}

export default function HostFiles() {
  const [path, setPath] = useState('')
  const [data, setData] = useState<Listing | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'name', desc: false })
  const request = useRef(0)

  async function load(nextPath = path) {
    const id = ++request.current
    setBusy(true); setError('')
    try {
      const result = await api.get<Listing>(`/api/host/files${qs({ path: nextPath })}`)
      if (id !== request.current) return
      setData(result); setPath(nextPath)
    } catch (e) { if (id === request.current) setError(e instanceof Error ? e.message : '读取失败') }
    finally { if (id === request.current) setBusy(false) }
  }

  useEffect(() => { void load('') }, [])

  async function upload(file: File) {
    setBusy(true); setError('')
    try {
      const form = new FormData(); form.set('path', path); form.set('file', file, file.name)
      const response = await fetch('/api/host/files/upload', { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': getCsrf() }, body: form })
      if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.error || `上传失败（HTTP ${response.status}）`) }
      notify(`上传完成：${file.name}（${fmtBytes(file.size)}）`, 'success')
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : '上传失败') }
    finally { setBusy(false) }
  }

  const segments = path ? path.split('/').filter(Boolean) : []
  const entries = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase()
    return [...(data?.entries ?? [])]
      .filter((entry) => !query || entry.name.toLocaleLowerCase().includes(query))
      .sort((a, b) => {
        if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1
        const result = sort.key === 'size' ? a.size - b.size : sort.key === 'type' ? Number(a.is_dir) - Number(b.is_dir) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        return result * (sort.desc ? -1 : 1)
      })
  }, [data, filter, sort])

  function toggleSort(key: SortKey) { setSort((current) => ({ key, desc: current.key === key ? !current.desc : false })) }
  function breadcrumbPath(index: number) { return segments.slice(0, index + 1).join('/') }

  return <div className="page-body host-files-page">
    <div className="page-head">
      <div><h1>宿主机文件</h1><p className="text-muted">浏览 DockerMan 已挂载的 Compose 项目目录；宿主机其他目录未挂载。</p></div>
      <label className="btn btn-primary host-upload"><Icon name="download" size={16} />上传文件<input type="file" hidden disabled={busy} onChange={(e) => { const file = e.currentTarget.files?.[0]; if (file) void upload(file); e.currentTarget.value = '' }} /></label>
    </div>

    <section className="host-files-panel" aria-label="宿主机文件浏览器">
      <div className="host-files-toolbar">
        <div className="host-files-crumbs" aria-label="目录路径">
          <button type="button" className="host-crumb" onClick={() => void load('')} aria-label="返回根目录"><Icon name="folder" size={15} /><span>项目目录</span></button>
          {segments.map((segment, index) => <span className="host-crumb-part" key={`${segment}-${index}`}><Icon name="chevronRight" size={14} /><button type="button" className="host-crumb" onClick={() => void load(breadcrumbPath(index))}>{segment}</button></span>)}
        </div>
        <div className="host-files-actions">
          <button type="button" className="btn btn-secondary btn-sm" disabled={!path || busy} onClick={() => void load(parentPath(path))}><Icon name="arrowLeft" size={15} />上一级</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void load()} aria-label="刷新目录"><Icon name="refresh" size={15} />刷新</button>
        </div>
      </div>
      <div className="host-files-meta"><span className="mono" title={data?.root}>{data?.root ?? (busy ? '正在读取目录…' : 'Compose 项目目录')}</span><span>{entries.length} 项</span></div>
      <div className="host-files-filter"><Icon name="compass" size={16} /><input aria-label="筛选文件名" autoComplete="off" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="筛选当前目录…" /><span className="text-muted small">{filter ? `${entries.length} 条匹配` : '文件夹优先'}</span></div>

      {error ? <StateBlock kind="error" message={error} onRetry={() => void load()} /> : busy && !data ? <StateBlock kind="loading" message="正在读取目录…" /> : data && entries.length === 0 ? <StateBlock kind="empty" message={filter ? '没有匹配的文件或目录' : '此目录为空'} /> : data ? <div className="table-scroll host-files-scroll" tabIndex={0} role="region" aria-label="宿主机文件列表">
        <table className="table host-files-table"><thead><tr>
          <th><button type="button" className="host-sort" onClick={() => toggleSort('name')}>名称 <span>{sort.key === 'name' ? (sort.desc ? '↓' : '↑') : '↕'}</span></button></th>
          <th><button type="button" className="host-sort" onClick={() => toggleSort('type')}>类型 <span>{sort.key === 'type' ? (sort.desc ? '↓' : '↑') : '↕'}</span></button></th>
          <th><button type="button" className="host-sort" onClick={() => toggleSort('size')}>大小 <span>{sort.key === 'size' ? (sort.desc ? '↓' : '↑') : '↕'}</span></button></th>
          <th className="host-action-heading">操作</th>
        </tr></thead><tbody>{entries.map((entry) => <tr key={entry.path}>
          <td><div className="host-entry-name"><span className={`host-file-icon ${entry.is_dir ? 'is-folder' : ''}`}><Icon name={entry.is_dir ? 'folder' : 'image'} size={17} /></span>{entry.is_dir ? <button type="button" className="link-btn" onClick={() => void load(entry.path)}>{entry.name}</button> : <span className="host-entry-label" title={entry.name}>{entry.name}</span>}</div></td>
          <td><span className="tag tag-muted">{entry.is_dir ? '文件夹' : '文件'}</span></td>
          <td className="host-size">{entry.is_dir ? '—' : fmtBytes(entry.size)}</td>
          <td className="host-entry-actions">{entry.is_dir ? <span className="text-muted">—</span> : <a className="btn btn-secondary btn-xs" href={`/api/host/file?${new URLSearchParams({ path: entry.path })}`}><Icon name="download" size={14} />下载</a>}</td>
        </tr>)}</tbody></table>
      </div> : null}
      <div className="host-files-foot"><Icon name="info" size={14} /><span>路径限制在已挂载目录内；文件仅支持下载与上传，不会直接编辑或删除。</span></div>
    </section>
  </div>
}
