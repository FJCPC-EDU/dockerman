import { useEffect, useState } from 'react'
import { api, type ContainerRow, type ContainersResp, type NavigationConfig, type NavigationCustom, type NavigationOverride } from '../api'
import { notify, useLoad } from '../lib'
import { Field, Modal } from '../components/Modal'
import StateBlock from '../components/StateBlock'
import Icon from '../components/Icon'
import { accessHost, accessURL, containerPortLinks, normalizePath, primaryPortLink } from './port-links'
import './navigation.css'

type Editor =
  | { kind: 'auto'; name: string; title: string; path: string; icon: string; autoPort: number; port: string }
  | { kind: 'custom'; id: string; title: string; url: string; icon: string }

function parsePort(value: string): number | null {
  const n = Number(value.trim())
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : null
}

function randomID(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `nav-${Date.now().toString(36)}`
}

function withScheme(value: string): string {
  const v = value.trim()
  return /^https?:\/\//i.test(v) ? v : `http://${v}`
}

function NavIcon({ src, title }: { src: string; title: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])
  if (!src || failed) return <span className="nav-icon nav-icon-fallback" aria-hidden="true">{title.trim().charAt(0).toUpperCase() || '?'}</span>
  return <img className="nav-icon" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}

export default function Navigation() {
  const list = useLoad<ContainersResp>(() => api.get<ContainersResp>('/api/containers'))
  const saved = useLoad<NavigationConfig>(() => api.get<NavigationConfig>('/api/navigation'))
  const [config, setConfig] = useState<NavigationConfig>({ overrides: {}, custom: [] })
  const [editor, setEditor] = useState<Editor | null>(null)
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (saved.data) setConfig({ overrides: saved.data.overrides ?? {}, custom: saved.data.custom ?? [] })
  }, [saved.data])

  const containers = list.data?.containers ?? []
  const apps = containers.flatMap((c) => {
    const links = containerPortLinks(c.ports ?? [])
    if (!links.length) return []
    const override = config.overrides[c.name]
    const primary = primaryPortLink(c.ports ?? [], override?.path, override?.host_port)
    if (!primary) return []
    return [{ container: c, links, primary, override }]
  })

  const custom = config.custom

  async function save(next: NavigationConfig): Promise<boolean> {
    if (!saved.data) { notify('导航配置尚未读取成功，暂不能保存，请稍后重试', 'warning'); return false }
    const previous = config
    setConfig(next)
    setSaving(true)
    try {
      const result = await api.put<NavigationConfig>('/api/navigation', next)
      setConfig({ overrides: result.overrides ?? {}, custom: result.custom ?? [] })
      notify('导航配置已保存', 'success')
      return true
    } catch (e) {
      setConfig(previous)
      notify(e instanceof Error ? e.message : '保存导航配置失败', 'error')
      return false
    } finally {
      setSaving(false)
    }
  }

  function openAuto(c: ContainerRow, override?: NavigationOverride) {
    setEditor({
      kind: 'auto',
      name: c.name,
      title: override?.title || c.name,
      path: override?.path || '',
      icon: override?.icon || '',
      autoPort: primaryPortLink(c.ports ?? [])?.hostPort ?? 80,
      port: override?.host_port ? String(override.host_port) : '',
    })
  }

  function openCustom(item?: NavigationCustom) {
    setEditor(item
      ? { kind: 'custom', id: item.id, title: item.title, url: item.url, icon: item.icon }
      : { kind: 'custom', id: randomID(), title: '', url: '', icon: '' })
  }

  async function saveEditor() {
    if (!editor || saving) return
    if (editor.kind === 'auto') {
      const overrides = { ...config.overrides }
      const path = normalizePath(editor.path)
      const title = editor.title.trim()
      const icon = editor.icon.trim()
      const port = parsePort(editor.port)
      if (editor.port.trim() && !port) { notify('默认端口应为 1-65535', 'warning'); return }
      const hostPort = port && port !== editor.autoPort ? port : 0
      if (!path && title === editor.name && !icon && !hostPort) delete overrides[editor.name]
      else overrides[editor.name] = { path, title, icon, host_port: hostPort }
      if (await save({ ...config, overrides })) setEditor(null)
      return
    }
    const title = editor.title.trim()
    const rawURL = editor.url.trim()
    if (!title || !rawURL) { notify('请填写名称和地址', 'warning'); return }
    const item: NavigationCustom = { id: editor.id, title, url: withScheme(rawURL), icon: editor.icon.trim() }
    const exists = custom.some((x) => x.id === item.id)
    const next = exists ? custom.map((x) => x.id === item.id ? item : x) : [...custom, item]
    if (await save({ ...config, custom: next })) setEditor(null)
  }

  async function removeCustom(id: string) {
    if (saving) return
    if (await save({ ...config, custom: custom.filter((x) => x.id !== id) })) setEditor(null)
  }

  const editingExistingCustom = editor?.kind === 'custom' && custom.some((x) => x.id === editor.id)
  const needle = query.trim().toLowerCase()
  const visibleApps = apps.filter(({ container, primary, override }) => !needle || `${container.name} ${container.project} ${container.service} ${primary.url} ${override?.title ?? ''}`.toLowerCase().includes(needle))
  const visibleCustom = custom.filter((item) => !needle || `${item.title} ${item.url}`.toLowerCase().includes(needle))

  return <div className="page-body navigation-page">
    <div className="page-head">
      <div><h1>导航页</h1><p className="text-muted">当前访问地址 <code className="mono">{accessHost()}</code>。点击卡片直接打开应用；路径用于首页不在根目录的应用。</p></div>
      <div className="head-actions">
        <input className="input input-sm nav-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索应用 / 地址" aria-label="搜索导航应用" />
        <button type="button" className="btn btn-primary btn-sm" onClick={() => openCustom()}>新建应用</button>
      </div>
    </div>

    {list.error && !list.data && <StateBlock kind="error" message={list.error.message} onRetry={list.reload} />}
    {saved.error && !saved.data && <StateBlock kind="error" message={`导航配置读取失败：${saved.error.message}`} onRetry={saved.reload} />}

    {visibleCustom.length > 0 && <section className="card-section">
      <h2>自定义</h2>
      <div className="nav-grid">
        {visibleCustom.map((item) => <article className="nav-card" key={item.id}>
          <div className="nav-card-head">
            <NavIcon src={item.icon} title={item.title} />
            <div className="nav-card-title"><a href={item.url} target="_blank" rel="noreferrer">{item.title}</a><span className="mono small">{item.url}</span></div>
            <button type="button" className="btn btn-secondary btn-xs" onClick={() => openCustom(item)}>编辑</button>
          </div>
          <div className="nav-card-foot"><span className="tag tag-muted">自定义</span></div>
        </article>)}
      </div>
    </section>}

    <section className="card-section">
      <h2>容器应用 {apps.length ? <span className="text-muted small">（{apps.length}）</span> : null}</h2>
      {list.loading && !list.data ? <StateBlock kind="loading" /> : apps.length === 0 ? <StateBlock kind="empty" message="暂无可访问的已发布 TCP 端口" /> : visibleApps.length === 0 ? <StateBlock kind="empty" message="没有匹配的应用" /> : <div className="nav-grid">
        {visibleApps.map(({ container, links, primary, override }) => {
          const icon = override?.icon || new URL('/favicon.ico', primary.url).href
          const title = override?.title || container.name
          return <article className="nav-card" key={container.id}>
            <div className="nav-card-head">
              <NavIcon src={icon} title={title} />
              <div className="nav-card-title">
                <a href={primary.url} target="_blank" rel="noreferrer">{title}</a>
                <span className="mono small" title={primary.url}>{primary.url}</span>
              </div>
              <button type="button" className="btn btn-secondary btn-xs" onClick={() => openAuto(container, override)}>编辑</button>
            </div>
            <div className="nav-card-foot">
              <span className={`tag ${container.state === 'running' ? 'tag-success' : 'tag-muted'}`}>{container.state === 'running' ? '运行中' : container.state}</span>
              <div className="nav-ports">{links.map((link) => <a key={link.key} className="nav-port" href={accessURL(link.hostPort, override?.path)} target="_blank" rel="noreferrer" title={`打开 ${link.label}`}>{link.label}</a>)}</div>
            </div>
          </article>
        })}
      </div>}
    </section>

    <Modal open={editor !== null} title={editor?.kind === 'auto' ? '编辑容器应用' : editingExistingCustom ? '编辑自定义应用' : '新建应用'} onClose={() => setEditor(null)} footer={<>
      {editor?.kind === 'custom' && custom.some((x) => x.id === editor.id) && <button type="button" className="btn btn-danger btn-sm" disabled={saving} onClick={() => void removeCustom(editor.id)}>删除</button>}
      <span className="spacer" />
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditor(null)}>取消</button>
      <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void saveEditor()} aria-busy={saving}>{saving ? '保存中…' : '保存'}</button>
    </>}>
      {editor && <div className="form-stack">
        <Field label="名称"><input className="input" value={editor.title} onChange={(e) => setEditor({ ...editor, title: e.target.value })} placeholder="应用名称" /></Field>
        {editor.kind === 'auto' ? <>
          <Field label="首页路径" hint="例如 /admin 或 /app；留空表示根路径。">
            <input className="input mono" value={editor.path} onChange={(e) => setEditor({ ...editor, path: e.target.value })} placeholder="/" />
          </Field>
          <Field label="默认端口" hint={`留空时自动选择；当前自动端口 ${editor.autoPort}。`}>
            <input className="input mono" inputMode="numeric" value={editor.port} onChange={(e) => setEditor({ ...editor, port: e.target.value })} placeholder={String(editor.autoPort)} />
          </Field>
          <Field label="访问地址预览"><code className="mono small">{accessURL(parsePort(editor.port) ?? editor.autoPort, editor.path)}</code></Field>
        </> : <Field label="访问地址" hint="可以填写完整 URL；省略协议时自动补 http://。">
          <input className="input mono" value={editor.url} onChange={(e) => setEditor({ ...editor, url: e.target.value })} placeholder="http://192.168.1.10:8080" />
        </Field>}
        <Field label="图标地址" hint="可选。留空时使用应用根目录的 favicon.ico。">
          <input className="input mono" value={editor.icon} onChange={(e) => setEditor({ ...editor, icon: e.target.value })} placeholder="https://example.com/icon.png" />
        </Field>
        {editor.kind === 'auto' && <p className="text-muted small"><Icon name="info" size={14} /> 清除名称/路径/端口/图标中的自定义内容即可恢复默认。</p>}
      </div>}
    </Modal>
  </div>
}