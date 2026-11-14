import { useEffect, useRef, useState } from 'react'
import './registry-probe.css'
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
    if (!/^https?:\/\//i.test(raw) || !['http:', 'https:'].includes(url.protocol) || !url.hostname || url.hash || url.search || url.username || url.password
      || raw.length > 2048 || raw !== raw.trim() || /[\r\n\t%?#\\]/.test(raw) || (proxy && url.pathname !== '/')) return proxy ? '代理须为 HTTP(S) 根地址，且不含凭据、查询参数或片段' : '镜像源须为完整 HTTP(S) URL，且不含凭据、查询参数或片段'
    return ''
  } catch { return proxy ? '代理地址格式无效' : '镜像源地址格式无效' }
}

type MirrorLists = Pick<RegistryConfig, 'docker_hub_mirrors' | 'ghcr_mirrors'>
export interface RegistryProbeTarget { registry: 'docker_hub' | 'ghcr'; url: string }
export interface RegistryProbeResult extends RegistryProbeTarget {
  status: 'available' | 'unavailable' | 'auth_required' | 'unknown'
  available: boolean; duration_ms: number; detail: string
}
const probeLabels = { available: '可用', unavailable: '失败', auth_required: '鉴权', unknown: '未知' }
const probeTones = { available: 'success', unavailable: 'danger', auth_required: 'warning', unknown: 'muted' }
function sourceUrl(raw: string): string {
  try { return new URL(raw.trim()).href.replace(/\/+$/, '') } catch { return raw.trim() }
}
export function registryProbeKey(target: RegistryProbeTarget): string { return `${target.registry}\n${sourceUrl(target.url)}` }
export function registryDraftError(next: RegistryConfig): string {
  if (next.docker_hub_mirrors.length > 16 || next.ghcr_mirrors.length > 16) return '每类选定镜像源最多 16 个'
  if (next.no_proxy.length > 4096 || /[\r\n]/.test(next.no_proxy) || next.no_proxy.split(',').filter((s) => s.trim()).length > 256) return 'NO_PROXY 须为不含换行的逗号列表，最多 4096 字符 / 256 项'
  return [...next.docker_hub_mirrors, ...next.ghcr_mirrors].map((u) => registryUrlError(u)).find(Boolean)
    || (next.proxy_url ? registryUrlError(next.proxy_url, true) : '')
}
export function registryProbeTargets(settings: RegistrySettings, config: RegistryConfig, added: MirrorLists): RegistryProbeTarget[] {
  const targets = new Map<string, RegistryProbeTarget>()
  for (const [registry, urls] of [
    ['docker_hub', [...settings.catalog.docker_hub.map((s) => s.url), ...config.docker_hub_mirrors, ...added.docker_hub_mirrors, ...settings.daemon.registry_mirrors]],
    ['ghcr', [...settings.catalog.ghcr.map((s) => s.url), ...config.ghcr_mirrors, ...added.ghcr_mirrors]],
  ] as const) {
    for (const raw of urls) {
      const problem = registryUrlError(raw.trim())
      if (problem) throw new Error(`来源列表含无效 URL：${problem}`)
      const target = { registry, url: sourceUrl(raw) }
      targets.set(registryProbeKey(target), target)
    }
  }
  if (targets.size > 64) throw new Error('来源去重后超过 64 个，请减少来源再测试')
  return [...targets.values()]
}
export function isRegistryProbeResponse(v: unknown, targets: RegistryProbeTarget[]): v is { results: RegistryProbeResult[] } {
  if (!record(v) || !Array.isArray(v.results) || !targets.length || targets.length > 64 || v.results.length !== targets.length) return false
  const expected = new Set(targets.map(registryProbeKey)), seen = new Set<string>()
  if (expected.size !== targets.length) return false
  return v.results.every((r) => {
    if (!record(r) || (r.registry !== 'docker_hub' && r.registry !== 'ghcr') || typeof r.url !== 'string' || registryUrlError(r.url)
      || typeof r.status !== 'string' || !['available', 'unavailable', 'auth_required', 'unknown'].includes(r.status) || typeof r.available !== 'boolean'
      || r.available !== (r.status === 'available') || typeof r.duration_ms !== 'number' || !Number.isFinite(r.duration_ms) || r.duration_ms < 0 || typeof r.detail !== 'string') return false
    const key = registryProbeKey({ registry: r.registry, url: r.url })
    if (!expected.has(key) || seen.has(key)) return false
    seen.add(key); return true
  }) && seen.size === expected.size
}

export default function RegistrySettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useLoad<RegistrySettings>(async () => {
    const r = await api.get<RegistrySettings>('/api/docker/settings')
    if (!isRegistrySettings(r)) throw new ApiError(502, '镜像源设置响应格式异常，请重新读取')
    return r
  })
  const [config, setConfig] = useState<RegistryConfig | null>(null)
  const [added, setAdded] = useState<MirrorLists>({ docker_hub_mirrors: [], ghcr_mirrors: [] })
  const [customHub, setCustomHub] = useState('')
  const [customGHCR, setCustomGHCR] = useState('')
  const [busy, setBusy] = useState<'save' | 'probe' | null>(null)
  const pending = useRef<typeof busy>(null), request = useRef(0)
  const [results, setResults] = useState<RegistryProbeResult[] | null>(null)
  const [probeError, setProbeError] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    if (!settings.data) return
    const next = settings.data.config
    setConfig({ ...next })
    setAdded((prev) => ({ docker_hub_mirrors: [...new Set([...prev.docker_hub_mirrors, ...next.docker_hub_mirrors].map(sourceUrl))], ghcr_mirrors: [...new Set([...prev.ghcr_mirrors, ...next.ghcr_mirrors].map(sourceUrl))] }))
    setResults(null); setProbeError('')
  }, [settings.data])
  useEffect(() => () => { request.current += 1 }, [])

  function invalidate() { request.current += 1; setResults(null); setProbeError(''); setSaved(false); setError('') }
  function change(next: RegistryConfig) { if (!pending.current) { setConfig(next); invalidate() } }
  function close() { if (pending.current !== 'save') { request.current += 1; onClose() } }
  function addSource(field: keyof MirrorLists, raw: string) {
    if (!config || pending.current) return
    const problem = registryUrlError(raw.trim())
    if (problem) { setError(problem); return }
    const url = sourceUrl(raw)
    change({ ...config, [field]: [...new Set([...config[field], url])] })
    setAdded((prev) => ({ ...prev, [field]: [...new Set([...prev[field], url])] }))
    if (field === 'docker_hub_mirrors') setCustomHub(''); else setCustomGHCR('')
  }
  function draft(): RegistryConfig {
    if (!config) throw new Error('尚未读取有效配置')
    if (customHub.trim() || customGHCR.trim()) throw new Error('自定义 URL 尚未加入来源列表，请先点击「添加来源」再测试或保存')
    const next = { ...config, proxy_url: config.proxy_url.trim(), no_proxy: config.no_proxy.trim() }
    const problem = registryDraftError(next)
    if (problem) throw new Error(problem)
    return next
  }
  async function save() {
    if (!config || !settings.data || settings.error || settings.loading || pending.current) return
    const id = ++request.current
    pending.current = 'save'; setBusy('save'); setError(''); setSaved(false); setResults(null); setProbeError('')
    try {
      const r = await api.put<RegistrySettings>('/api/docker/settings', { config: draft() })
      if (id !== request.current) return
      if (!isRegistrySettings(r)) throw new Error('保存回执格式异常，请重新读取确认实际配置')
      settings.setData(r); setConfig({ ...r.config }); setSaved(true)
      notify('镜像源与应用代理已校验并保存；Docker 守护进程全局代理保持原样', 'success')
    } catch (e) { if (id === request.current) setError(e instanceof Error ? e.message : '保存设置失败') }
    finally { if (id === request.current) { pending.current = null; setBusy(null) } }
  }
  async function testSources() {
    if (!config || !settings.data || settings.error || settings.loading || pending.current) return
    const id = ++request.current
    pending.current = 'probe'; setBusy('probe'); setResults(null); setProbeError(''); setError('')
    try {
      const next = draft(), targets = registryProbeTargets(settings.data, next, added)
      if (!targets.length) throw new Error('来源列表为空，请先添加来源')
      const r = await api.post<unknown>('/api/docker/settings/test', { config: next, targets })
      if (id !== request.current) return
      if (!isRegistryProbeResponse(r, targets)) throw new Error('测试回执格式异常或来源不匹配；未收到有效结果，请重试')
      setResults(r.results)
    } catch (e) { if (id === request.current) setProbeError(e instanceof Error ? e.message : '测试请求失败') }
    finally { if (id === request.current) { pending.current = null; setBusy(null) } }
  }
  function probeStatus(registry: RegistryProbeTarget['registry'], url: string) {
    const result = results?.find((r) => registryProbeKey(r) === registryProbeKey({ registry, url }))
    const label = result ? probeLabels[result.status] : busy === 'probe' ? '测试中…' : probeError ? '未知' : '未测试'
    const detail = result?.detail.replace(/\s+/g, ' ').trim() ?? ''
    return <span className="registry-probe-result"><span className={`tag tag-${result ? probeTones[result.status] : busy === 'probe' ? 'info' : 'muted'}`}>{label}</span>{result && <><span className="mono small">{Math.round(result.duration_ms)} ms</span><span className="registry-probe-detail small text-muted" title={detail}>{detail.length > 100 ? `${detail.slice(0, 100)}…` : detail || '未返回详情'}</span></>}</span>
  }

  return <Modal open title="镜像源与应用代理" onClose={close} closeDisabled={busy === 'save'} wide headerActions={<button type="button" className="btn btn-secondary btn-sm registry-probe-test" disabled={busy !== null || settings.loading || !!settings.error || !config || !settings.data} aria-busy={busy === 'probe'} onClick={() => void testSources()} title="按当前草稿测试全部来源，不保存、不拉取镜像">{busy === 'probe' ? '测试中…' : '测试所有源'}</button>} footer={<>
    <button type="button" className="btn btn-secondary" disabled={busy === 'save'} onClick={close}>关闭</button>
    <button type="submit" form="registry-settings-form" className="btn btn-primary" disabled={busy !== null || settings.loading || !!settings.error || !config} aria-busy={busy === 'save'}>{busy === 'save' ? '校验并保存中…' : '校验并保存'}</button>
  </>}>
    <div className="registry-settings">
      <div className="callout callout-info">测试使用当前草稿的应用代理 / NO_PROXY，独立探测全部预设、已添加自定义和 daemon 来源；不保存草稿、不拉取镜像。修改配置后清除旧测试结果。保存仅更新应用配置，Docker 守护进程的全局代理与 registry mirrors 保持原样。</div>
      {settings.loading && !config ? <StateBlock kind="loading" /> : settings.error ? <StateBlock kind={classifyError(settings.error) ?? 'error'} message={settings.error.message} onRetry={settings.reload} /> : config && settings.data && <form id="registry-settings-form" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <fieldset className="plain-fieldset" disabled={busy !== null}>
          <label className="check-row"><input type="checkbox" checked={config.use_mirrors} onChange={(e) => change({ ...config, use_mirrors: e.target.checked })} />启用选定镜像源</label>
          <div className="form-grid registry-probe-groups">{([
            { key: 'docker_hub_mirrors', registry: 'docker_hub', title: 'Docker Hub 镜像源', catalog: settings.data.catalog.docker_hub, custom: customHub, setCustom: setCustomHub },
            { key: 'ghcr_mirrors', registry: 'ghcr', title: 'GHCR 镜像源', catalog: settings.data.catalog.ghcr, custom: customGHCR, setCustom: setCustomGHCR },
          ] as const).map((group) => {
            const custom = [...new Set([...added[group.key], ...config[group.key]])].filter((url) => !group.catalog.some((s) => registryProbeKey({ registry: group.registry, url: s.url }) === registryProbeKey({ registry: group.registry, url }))).map((url) => ({ name: '自定义镜像源', url }))
            const sources = [...new Map([...group.catalog, ...custom].map((s) => [registryProbeKey({ registry: group.registry, url: s.url }), s])).values()]
            return <section className="form-block registry-source-group" key={group.key}><h3>{group.title}</h3><div className="registry-source-list">{sources.length ? sources.map((source) => {
              const key = registryProbeKey({ registry: group.registry, url: source.url })
              return <label className="check-row registry-source-option registry-probe-source" key={key}><input type="checkbox" checked={config[group.key].some((url) => registryProbeKey({ registry: group.registry, url }) === key)} onChange={(e) => change({ ...config, [group.key]: e.target.checked ? [...new Set([...config[group.key], sourceUrl(source.url)])] : config[group.key].filter((url) => registryProbeKey({ registry: group.registry, url }) !== key) })} /><span className="registry-source-description"><strong>{source.name}</strong><span className="mono small">{source.url}</span></span>{probeStatus(group.registry, source.url)}</label>
            }) : <p className="text-muted">目录暂无来源，可添加自定义 URL。</p>}</div>
              <div className="registry-add-row"><Field label="自定义 URL" hint="添加后默认选中；取消选中仍可测试，关闭弹窗后不保留未保存列表。" htmlFor={`registry-${group.key}`}><input id={`registry-${group.key}`} className="input mono" value={group.custom} onChange={(e) => { if (!pending.current) { group.setCustom(e.target.value); invalidate() } }} placeholder="https://mirror.example.com" /></Field><button type="button" className="btn btn-secondary btn-sm" disabled={!group.custom.trim()} onClick={() => addSource(group.key, group.custom)}>添加来源</button></div>
            </section>
          })}</div>
          <div className="form-grid"><Field label="应用代理地址" hint="HTTP(S) 根地址；留空直连，仅作用于应用注册表检查。" htmlFor="registry-proxy"><input id="registry-proxy" className="input mono" value={config.proxy_url} onChange={(e) => change({ ...config, proxy_url: e.target.value })} autoComplete="off" /></Field>
          <Field label="不走代理的目标（NO_PROXY）" hint="逗号分隔的域名 / IP / CIDR，可带端口；实际规则由后端校验。" htmlFor="registry-no-proxy"><input id="registry-no-proxy" className="input mono" value={config.no_proxy} onChange={(e) => change({ ...config, no_proxy: e.target.value })} /></Field></div>
        </fieldset>
        {busy === 'save' && <p className="callout callout-info" role="status">等待后端校验与保存回执；期间保留当前选择，不提前显示成功。</p>}
        {busy === 'probe' && <p className="callout callout-info" role="status">正在独立测试每个来源；期间锁定草稿，可关闭弹窗丢弃本次结果。</p>}
        {results && <p className="small text-muted" role="status">测试完成：{results.filter((r) => r.available).length} / {results.length} 个来源可用。结果仅代表应用侧此刻的注册表探测，不保证 Docker daemon 可拉取。</p>}
        {probeError && <p className="callout callout-danger" role="alert">{probeError}</p>}
        {error && <p className="callout callout-danger" role="alert">{error}</p>}
        {saved && <p className="callout callout-info" role="status">已收到保存成功回执，当前显示后端返回的实际配置。应用配置范围：{settings.data.scope}</p>}
      </form>}
      <p className="small text-muted">外部状态参考：<a href="https://status.anye.xyz/" target="_blank" rel="noopener noreferrer">Docker Hub 镜像监控</a> · <a href="https://status.anye.xyz/ghcr" target="_blank" rel="noopener noreferrer">GHCR 镜像监控</a>。第三方服务仅供参考，不是镜像源可用性保证。</p>
      {settings.data && <section className="form-block"><h3>Docker 守护进程配置（只读）</h3><h4>registry mirrors（按 Docker Hub 类型测试）</h4><div className="registry-source-list registry-daemon-mirrors">{settings.data.daemon.registry_mirrors.length ? [...new Set(settings.data.daemon.registry_mirrors)].map((url) => <div className="registry-probe-source" key={url}><Copyable value={url} />{probeStatus('docker_hub', url)}</div>) : <p className="text-muted">未配置</p>}</div><dl className="kv-grid registry-daemon"><div><dt>HTTP proxy</dt><dd><Copyable value={settings.data.daemon.http_proxy || '未配置'} /></dd></div><div><dt>HTTPS proxy</dt><dd><Copyable value={settings.data.daemon.https_proxy || '未配置'} /></dd></div><div><dt>NO_PROXY</dt><dd><Copyable value={settings.data.daemon.no_proxy || '未配置'} /></dd></div></dl></section>}
    </div>
  </Modal>
}
