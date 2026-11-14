import { useEffect, useState } from 'react'
import { api, ApiError, type RegistrySettings as RegistryConfig, type DockerSettingsResp as RegistrySettings } from '../api'
import { notify, useLoad } from '../lib'
import { Field, Modal } from './Modal'
import Copyable from './Copyable'
import StateBlock, { classifyError } from './StateBlock'

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const stringList = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string')
export function isRegistrySettings(v: unknown): v is RegistrySettings {
  if (!record(v) || !record(v.config) || !record(v.catalog) || !record(v.daemon) || typeof v.scope !== 'string') return false
  if (!stringList(v.config.docker_hub_mirrors) || !stringList(v.config.ghcr_mirrors) || typeof v.config.use_mirrors !== 'boolean'
    || typeof v.config.proxy_url !== 'string' || typeof v.config.no_proxy !== 'string') return false
  if (!stringList(v.daemon.registry_mirrors) || !['http_proxy', 'https_proxy', 'no_proxy'].every((k) => record(v.daemon) && typeof v.daemon[k] === 'string')) return false
  return ['docker_hub', 'ghcr'].every((k) => record(v.catalog) && Array.isArray(v.catalog[k]) && (v.catalog[k] as unknown[]).every((r) => record(r) && typeof r.name === 'string' && typeof r.url === 'string'))
}
export function registryUrlError(raw: string, proxy = false): string {
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.hash || url.search || url.username || url.password
      || raw.length > 2048 || /[\r\n\t%]/.test(raw) || (proxy && url.pathname !== '/')) return proxy ? '代理须为 HTTP(S) 根地址，且不含凭据、查询参数或片段' : '镜像源须为完整 HTTP(S) URL，且不含凭据、查询参数或片段'
    return ''
  } catch { return proxy ? '代理地址格式无效' : '镜像源地址格式无效' }
}

export default function RegistrySettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useLoad<RegistrySettings>(async () => {
    const r = await api.get<RegistrySettings>('/api/docker/settings')
    if (!isRegistrySettings(r)) throw new ApiError(502, '镜像源设置响应格式异常，请重新读取')
    return r
  })
  const [config, setConfig] = useState<RegistryConfig | null>(null)
  const [customHub, setCustomHub] = useState('')
  const [customGHCR, setCustomGHCR] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (settings.data) setConfig({ ...settings.data.config }) }, [settings.data])

  function change(next: RegistryConfig) { setConfig(next); setSaved(false); setError('') }
  function addSource(field: 'docker_hub_mirrors' | 'ghcr_mirrors', raw: string) {
    if (!config || busy) return
    const url = raw.trim(), problem = registryUrlError(url)
    if (problem) { setError(problem); return }
    change({ ...config, [field]: [...new Set([...config[field], url])] })
    if (field === 'docker_hub_mirrors') setCustomHub(''); else setCustomGHCR('')
  }
  async function save() {
    if (!config || busy) return
    if (customHub.trim() || customGHCR.trim()) { setError('自定义 URL 尚未加入来源列表，请先点击「添加来源」再保存'); return }
    const next = { ...config, proxy_url: config.proxy_url.trim(), no_proxy: config.no_proxy.trim() }
    const invalid = [...next.docker_hub_mirrors, ...next.ghcr_mirrors].map((u) => registryUrlError(u)).find(Boolean)
      || (next.proxy_url ? registryUrlError(next.proxy_url, true) : '')
    if (invalid) { setError(invalid); return }
    setBusy(true); setError(''); setSaved(false)
    try {
      const r = await api.put<RegistrySettings>('/api/docker/settings', { config: next })
      if (!isRegistrySettings(r)) throw new Error('保存回执格式异常，请重新读取确认实际配置')
      settings.setData(r); setConfig({ ...r.config }); setSaved(true)
      notify('镜像源与应用代理已校验并保存；Docker 守护进程全局代理保持原样', 'success')
    } catch (e) { setError(e instanceof Error ? e.message : '保存设置失败') }
    finally { setBusy(false) }
  }

  return <Modal open title="镜像源与应用代理" onClose={() => { if (!busy) onClose() }} closeDisabled={busy} wide footer={<>
    <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>关闭</button>
    <button type="submit" form="registry-settings-form" className="btn btn-primary" disabled={busy || settings.loading || !!settings.error || !config} aria-busy={busy}>{busy ? '校验并保存中…' : '校验并保存'}</button>
  </>}>
    <div className="registry-settings">
      <div className="callout callout-info">应用代理只作用于 dockerman 注册表检查；镜像拉取通过选定镜像源。Docker 守护进程的全局代理与 registry mirrors 在下方只读展示，保存本表单仅更新应用配置。</div>
      {settings.loading && !config ? <StateBlock kind="loading" /> : settings.error ? <StateBlock kind={classifyError(settings.error) ?? 'error'} message={settings.error.message} onRetry={settings.reload} /> : config && settings.data && <form id="registry-settings-form" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <fieldset className="plain-fieldset" disabled={busy}>
          <label className="check-row"><input type="checkbox" checked={config.use_mirrors} onChange={(e) => change({ ...config, use_mirrors: e.target.checked })} />启用选定镜像源</label>
          <div className="form-grid">{([
            { key: 'docker_hub_mirrors', title: 'Docker Hub 镜像源', catalog: settings.data.catalog.docker_hub, custom: customHub, setCustom: setCustomHub },
            { key: 'ghcr_mirrors', title: 'GHCR 镜像源', catalog: settings.data.catalog.ghcr, custom: customGHCR, setCustom: setCustomGHCR },
          ] as const).map((group) => {
            const sources = [...group.catalog, ...config[group.key].filter((url) => !group.catalog.some((s) => s.url === url)).map((url) => ({ name: '自定义镜像源', url }))]
            return <section className="form-block registry-source-group" key={group.key}><h3>{group.title}</h3><div className="registry-source-list">{sources.length ? sources.map((source) => <label className="check-row registry-source-option" key={source.url}><input type="checkbox" checked={config[group.key].includes(source.url)} onChange={(e) => change({ ...config, [group.key]: e.target.checked ? [...new Set([...config[group.key], source.url])] : config[group.key].filter((url) => url !== source.url) })} /><span><strong>{source.name}</strong><span className="mono small">{source.url}</span></span></label>) : <p className="text-muted">目录暂无来源，可添加自定义 URL。</p>}</div>
              <Field label="自定义 URL" hint="添加后默认选中；保存时由后端校验地址与实际配置。" htmlFor={`registry-${group.key}`}><input id={`registry-${group.key}`} className="input mono" value={group.custom} onChange={(e) => { group.setCustom(e.target.value); setSaved(false) }} placeholder="https://mirror.example.com" /></Field><button type="button" className="btn btn-secondary btn-sm" disabled={!group.custom.trim()} onClick={() => addSource(group.key, group.custom)}>添加来源</button>
            </section>
          })}</div>
          <Field label="应用代理地址" hint="留空为直连，例如 http://proxy.example.com:7890；用于注册表更新检查，不设置守护进程代理。" htmlFor="registry-proxy"><input id="registry-proxy" className="input mono" value={config.proxy_url} onChange={(e) => change({ ...config, proxy_url: e.target.value })} autoComplete="off" /></Field>
          <Field label="不走代理的目标（NO_PROXY）" hint="逗号分隔的域名 / IP，例如 localhost,127.0.0.1" htmlFor="registry-no-proxy"><input id="registry-no-proxy" className="input mono" value={config.no_proxy} onChange={(e) => change({ ...config, no_proxy: e.target.value })} /></Field>
        </fieldset>
        {busy && <p className="callout callout-info" role="status">等待后端校验与保存回执；期间保留当前选择，不提前显示成功。</p>}
        {error && <p className="callout callout-danger" role="alert">{error}</p>}
        {saved && <p className="callout callout-info" role="status">已收到保存成功回执，当前显示后端返回的实际配置。应用配置范围：{settings.data.scope}</p>}
      </form>}
      <p className="small text-muted">外部状态参考：<a href="https://status.anye.xyz/" target="_blank" rel="noopener noreferrer">Docker Hub 镜像监控</a> · <a href="https://status.anye.xyz/ghcr" target="_blank" rel="noopener noreferrer">GHCR 镜像监控</a>。第三方服务仅供参考，不是镜像源可用性保证。</p>
      {settings.data && <section className="form-block"><h3>Docker 守护进程配置（只读）</h3><dl className="kv-grid registry-daemon"><div><dt>registry mirrors</dt><dd>{settings.data.daemon.registry_mirrors.length ? settings.data.daemon.registry_mirrors.map((url) => <Copyable key={url} value={url} />) : '未配置'}</dd></div><div><dt>HTTP proxy</dt><dd><Copyable value={settings.data.daemon.http_proxy || '未配置'} /></dd></div><div><dt>HTTPS proxy</dt><dd><Copyable value={settings.data.daemon.https_proxy || '未配置'} /></dd></div><div><dt>NO_PROXY</dt><dd><Copyable value={settings.data.daemon.no_proxy || '未配置'} /></dd></div></dl></section>}
    </div>
  </Modal>
}
