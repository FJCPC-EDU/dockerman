import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url), ts = require('typescript'), esbuild = require('esbuild')
const React = require('react'), { renderToStaticMarkup } = require('react-dom/server')
const { StaticRouter } = require('react-router-dom/server')
function load(name, external = {}) {
  const path = fileURLToPath(new URL(name, import.meta.url))
  const code = name.endsWith('.tsx') ? esbuild.buildSync({ entryPoints: [path], bundle: true, platform: 'node', format: 'cjs', write: false, loader: { '.css': 'empty' }, external: ['react', 'react/jsx-runtime', 'react-router-dom', '../api', '../lib'] }).outputFiles[0].text
    : ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((id) => external[id] ?? require(id), module, module.exports)
  return module.exports
}
const cache = load('dashboard-cache.ts')
class MemoryStorage {
  values = new Map()
  get length() { return this.values.size }
  key(n) { return [...this.values.keys()][n] ?? null }
  getItem(k) { return this.values.get(k) ?? null }
  setItem(k, v) { this.values.set(k, String(v)) }
  removeItem(k) { this.values.delete(k) }
  clear() { this.values.clear() }
}
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
const store = new MemoryStorage(), origin = 'http://localhost:9876', now = Date.now()
Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: { location: { origin }, sessionStorage: store } })
const key = (user) => `dockerman.dashboard.v1:${encodeURIComponent(window.location.origin)}:${encodeURIComponent(user)}`
const data = {
  docker: { connected: true, version: 'cached-docker-version', api_version: '1.45', host: 'local', os: 'linux', arch: 'amd64', error: '' },
  containers: { total: 4, running: 4, stopped: 0, paused: 0, abnormal: 0 }, images: 5, volumes: 2, projects: 3,
  stats: { available: true, cpu_percent: 400, mem_bytes: 512, mem_limit: 768, net_rx: 5000, net_tx: 6000, io_read: 20, io_write: 30, scope: '运行容器合计', host_cpu_percent: 25, host_mem_percent: 50, cpu_cores_used: 4, host_cpus: 16, host_mem_bytes: 1024 },
  disk: { available: true, images_bytes: 1024, containers_bytes: 10, volumes_bytes: 500, build_cache_bytes: 100, reclaimable_bytes: 100, note: '' },
  samples: [], recent_ops: [], events: [], recent_runs: [{ id: 1, task_id: null, source: 'manual', kind: 'update', target: 'example', status: 'failure', started: now / 1000, finished: now / 1000, error: 'actual failure', log: 'SECRET_LOG'.repeat(100000) }], failed_runs: [],
  generated_at: now / 1000, refreshing: false, cached: false, cache_age_seconds: 0, refresh_error: '',
}
try {
  assert.ok(cache.isDashboardSnapshot(data))
  for (const bad of [null, {}, { ...data, generated_at: 0 }, { ...data, docker: null }, { ...data, images: -1 }, { ...data, stats: { ...data.stats, host_cpu_percent: '25' } }, { ...data, samples: [null] }, { ...data, events: [{}] }, { ...data, refreshing: 'true' }, { ...data, cache_age_seconds: -1 }]) assert.equal(cache.isDashboardSnapshot(bad), false)
  assert.ok(cache.isDashboardSnapshot({ ...data, stats: { ...data.stats, host_cpu_percent: null, host_mem_percent: null } }))
  cache.writeDashboardCache('', data); assert.equal(store.length, 0)
  cache.writeDashboardCache('alice', data); cache.writeDashboardCache('bob', { ...data, images: 8 })
  assert.equal(cache.readDashboardCache('alice').images, 5); assert.equal(cache.readDashboardCache('bob').images, 8)
  assert.equal(cache.readDashboardCache('alice').recent_runs[0].log, '')
  assert.doesNotMatch(store.getItem(key('alice')), /SECRET_LOG/)
  window.location.origin = 'http://another-origin.test'; assert.equal(cache.readDashboardCache('alice'), null)
  cache.writeDashboardCache('alice', data); cache.clearDashboardCache(); assert.equal(cache.readDashboardCache('alice'), null)
  window.location.origin = origin; assert.equal(cache.readDashboardCache('alice').images, 5)
  cache.clearDashboardCache('alice'); assert.equal(cache.readDashboardCache('alice'), null); assert.equal(cache.readDashboardCache('bob').images, 8)
  store.setItem('unrelated', 'preserved'); cache.clearDashboardCache(); assert.deepEqual([...store.values.keys()], ['unrelated'])
  for (const raw of ['{broken', JSON.stringify({ saved_at: now, data: {} }), JSON.stringify({ saved_at: now - cache.DASHBOARD_CACHE_MAX_AGE - 1000, data }), JSON.stringify({ saved_at: now, data: { ...data, generated_at: (now - cache.DASHBOARD_CACHE_MAX_AGE - 1000) / 1000 } }), JSON.stringify({ saved_at: now + 60000, data }), JSON.stringify({ saved_at: now, data: { ...data, generated_at: (now + 60000) / 1000 } }), 'x'.repeat(300000)]) {
    store.setItem(key('alice'), raw); assert.equal(cache.readDashboardCache('alice'), null); assert.equal(store.getItem(key('alice')), null)
  }
  cache.writeDashboardCache('alice', { ...data, generated_at: (now - cache.DASHBOARD_CACHE_MAX_AGE - 1000) / 1000 }); assert.equal(cache.readDashboardCache('alice'), null)
  const workingWindow = window
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin }, get sessionStorage() { throw new Error('storage blocked') } } })
  assert.equal(cache.readDashboardCache('alice'), null); cache.writeDashboardCache('alice', data); cache.clearDashboardCache()
  delete globalThis.window; assert.equal(cache.readDashboardCache('alice'), null); cache.clearDashboardCache()
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: workingWindow })
  const setItem = store.setItem; store.setItem = () => { throw new Error('quota exceeded') }; cache.writeDashboardCache('alice', data); store.setItem = setItem

  const lib = load('lib.ts', { './api': { ApiError: class ApiError extends Error { constructor(status, message) { super(message); this.status = status } } } })
  const calls = [], api = { get: async (path) => { calls.push(path); return data } }
  let response = null, error = null, loading = true
  const mockLib = { ...lib, useLoad: (loader) => { void loader(); return { data: response, error, loading, reload: () => {}, setData: () => {} } }, useInterval: () => {} }
  const external = { '../api': { api, qs: () => '', seg: encodeURIComponent, ApiError: class extends Error {} }, '../lib': mockLib }
  const images = load('pages/Images.tsx', external), compose = load('pages/Compose.tsx', external), dashboard = load('pages/Dashboard.tsx', external), cleanup = load('pages/Cleanup.tsx', external), registry = load('components/RegistrySettingsDialog.tsx', external)
  const image = { id: 'sha256:new' }, result = { ref: 'nginx:latest', image_id: image.id, remote_image_id: 'sha256:remote', update_available: false, status: 'current', checked_at: 1, error: '' }
  const find = images.indexImageUpdates([{ ...result, image_id: 'sha256:old' }, result])
  assert.equal(find(image, result.ref), result)
  assert.equal(find(image, 'nginx:other'), undefined)
  for (const [familiar, full] of [
    ['nginx', 'docker.io/library/nginx:latest'], ['nginx:main', 'docker.io/library/nginx:main'],
    ['owner/app:main', 'docker.io/owner/app:main'], ['docker.io/nginx:main', 'docker.io/library/nginx:main'],
    ['index.docker.io/library/nginx:main', 'docker.io/library/nginx:main'],
    ['registry-1.docker.io/library/nginx:main', 'docker.io/library/nginx:main'],
    ['ghcr.io/owner/app', 'ghcr.io/owner/app:latest'], ['localhost:5000/app', 'localhost:5000/app:latest'],
    ['ghcr.io/owner/app@sha256:digest', 'ghcr.io/owner/app@sha256:digest'],
    ['GHCR.IO/owner/app:Main', 'ghcr.io/owner/app:Main'],
    ['REGISTRY-1.DOCKER.IO/nginx:main', 'docker.io/library/nginx:main'],
    ['ghcr.io/owner/app:main@sha256:digest', 'ghcr.io/owner/app@sha256:digest'],
    ['localhost:5000/app:main@sha256:digest', 'localhost:5000/app@sha256:digest'],
  ]) {
    const normalized = { ...result, ref: full }
    const lookup = images.indexImageUpdates([normalized])
    assert.equal(lookup(image, familiar), normalized)
    assert.equal(lookup({ id: 'sha256:old' }, familiar), undefined)
  }
  const untagged = { ...result, ref: image.id, status: 'untagged' }
  assert.equal(images.indexImageUpdates([untagged])(image, ''), untagged)
  assert.equal(images.imageUpdateLabel().label, '未扫描')
  assert.equal(images.imageUpdateLabel(result).label, '已是最新')
  assert.equal(images.imageUpdateLabel({ ...result, update_available: null }).label, '检查未知')
  assert.equal(images.imageUpdateLabel({ ...result, status: 'unknown' }).label, '检查未知')
  assert.equal(images.imageUpdateLabel({ ...result, status: 'pinned' }).label, '固定 digest')
  assert.equal(images.imageUpdateLabel({ ...result, status: 'untagged' }).label, '无 tag，跳过')
  assert.equal(compose.hasComposeUpdate({ update_available: null, images: [result, { ...result, status: 'update', update_available: true }] }), true)
  assert.equal(compose.hasComposeUpdate({ update_available: null, images: [{ ...result, status: 'unknown', update_available: null }] }), false)
  assert.equal(compose.hasComposeUpdate(), false)
  const project = { dir: 'directory', files: { project: 'configured-name' } }
  assert.equal(compose.isSelfProject(project, [{ project: 'configured-name', id: 'self', protected: false }], 'self'), true)
  assert.equal(compose.isSelfProject(project, [{ project: 'configured-name', id: 'self', protected: true }]), true)
  assert.equal(compose.isSelfProject(project, [{ project: 'other', id: 'self', protected: true }], 'self'), false)
  for (const value of [null, undefined, NaN, -1, Infinity]) assert.equal(dashboard.resourceProgress(value), null)
  assert.equal(dashboard.resourceProgress(0), 0); assert.equal(dashboard.resourceProgress(25), 25); assert.equal(dashboard.resourceProgress(145), 100)
  cache.writeDashboardCache('alice', data)
  const render = (user = 'alice') => renderToStaticMarkup(React.createElement(StaticRouter, { location: '/' }, React.createElement(dashboard.default, { cacheKey: user })))
  let html = render()
  assert.match(html, /浏览器缓存快照/); assert.match(html, /正在校验登录状态/); assert.match(html, /cached-docker-version/)
  assert.match(html, /<progress max="100" value="25"/); assert.equal((html.match(/<progress /g) ?? []).length, 2)
  assert.match(html, /400\.0%/); assert.match(html, /网络接收（累计）/); assert.match(html, /0 MB/)
assert.match(html, /已用 0\.00MB/, 'The dashboard memory hint shows the usage alone'); assert.doesNotMatch(html, /宿主机 0 MB/, 'The dashboard memory hint no longer shows a total')
  assert.ok(calls.includes('/api/dashboard'), 'A cache hit must still invoke the authenticated API loader')
  response = { key: 'alice', snapshot: { ...data, docker: { ...data.docker, version: 'latest-docker-version' }, refreshing: true, cached: true } }; loading = false
  html = render(); assert.match(html, /latest-docker-version/); assert.match(html, /后端正在刷新/)
  response = { key: 'alice', snapshot: { refreshing: true, generated_at: 0 } }
  html = render(); assert.match(html, /cached-docker-version/)
  error = { status: 503, message: 'refresh failed' }; response = null
  html = render(); assert.match(html, /refresh failed/); assert.match(html, /cached-docker-version/)
  error = { status: 401, message: 'login required' }; html = render(); assert.match(html, /login required/); assert.doesNotMatch(html, /cached-docker-version/)
  error = null; response = { key: 'alice', snapshot: data }; loading = true
  assert.doesNotMatch(render('bob'), /cached-docker-version/, 'A prior user response must not appear for the next cache key')
  response = { key: 'alice', snapshot: { ...data, stats: { ...data.stats, host_cpu_percent: 145, host_mem_percent: null } } }; loading = false
  html = render(); assert.match(html, /145\.0%/); assert.match(html, /<progress max="100" value="100"/); assert.equal((html.match(/<progress /g) ?? []).length, 1)

  const object = { id: 'vol-id', name: 'database', type: 'volume', size: null, project: 'project-a', state: 'unused', note: '真实原因' }
  const category = { value: 'volumes', label: '数据卷', default: false, candidates: 1, estimate_bytes: null, precise: false, note: '无引用', available: true, objects: [object] }
  assert.equal(cleanup.cleanupCategoryAvailable(category), true); assert.equal(cleanup.cleanupCategoryAvailable({ ...category, available: false }), false); assert.equal(cleanup.cleanupCategoryAvailable({ ...category, objects: null }), false)
  const checklist = cleanup.cleanupConfirmObjects([category]).join('\n')
  for (const expected of ['vol-id', 'database', 'volume', '未知', 'project-a', 'unused', '真实原因']) assert.ok(checklist.includes(expected))
  assert.match(cleanup.cleanupConfirmObjects([{ ...category, available: false }]).join('\n'), /候选 未知.*对象明细未知/s)
  assert.deepEqual(lib.fmtBytes(119814149), '约 114.26 MB ≈ 0.11 GB')
  assert.equal(lib.fmtBytes(119799808), '约 114.25 MB ≈ 0.11 GB')
  assert.equal(lib.fmtBytes(1023), '0 MB')
  assert.equal(lib.fmtBytes(0), '0 MB')
  assert.equal(lib.fmtMemBytes(119814149), '114.26MB'); assert.equal(lib.fmtMemBytes(1.23 * 1024 ** 2), '1.23MB'); assert.equal(lib.fmtMemBytes(1.23 * 1024 ** 3), '1.23GB')
  assert.deepEqual(cleanup.cleanupTargets([{ ...category, value: 'dangling_images', objects: [{ ...object, id: 'same' }] }, { ...category, value: 'unused_images', objects: [{ ...object, id: 'same' }, { ...object, id: 'other' }] }]), [{ category: 'dangling_images', id: 'same' }, { category: 'unused_images', id: 'other' }])
  const settings = { config: { docker_hub_mirrors: ['https://mirror.example.com'], ghcr_mirrors: [], proxy_url: '', no_proxy: '', use_mirrors: true }, catalog: { docker_hub: [{ name: 'mirror', url: 'https://mirror.example.com' }], ghcr: [] }, daemon: { registry_mirrors: [], http_proxy: '', https_proxy: '', no_proxy: '' }, scope: 'application registry checks' }
  assert.ok(registry.isRegistrySettings(settings)); assert.equal(registry.isRegistrySettings({ ...settings, daemon: null }), false); assert.equal(registry.isRegistrySettings({ ...settings, config: { ...settings.config, docker_hub_mirrors: [1] } }), false)
  for (const url of ['https://mirror.example.com', 'http://localhost:5000/path']) assert.equal(registry.registryUrlError(url), '')
  for (const url of ['http://localhost:7890', 'https://proxy.example.com:8080']) assert.equal(registry.registryUrlError(url, true), '')
  for (const url of ['socks5://localhost:1080', 'socks5h://localhost:1080', 'http://user:pass@localhost:7890', 'http://localhost:7890/path']) assert.notEqual(registry.registryUrlError(url, true), '')
  for (const url of ['', 'not-a-url', 'file:///etc/hosts', 'javascript:alert(1)', 'https://mirror.example.com?token=x', 'https://user:pass@mirror.example.com']) assert.notEqual(registry.registryUrlError(url), '')
  const css = readFileSync(new URL('pages/enhancements.css', import.meta.url), 'utf8')
  require('postcss').parse(css); assert.doesNotMatch(css, /gradient\(|#[0-9a-f]{3,8}\b/i); assert.match(css, /focus-visible/)
  console.log('PASS: cache origin/user/TTL/corruption/quota/SSR isolation, log minimization, authenticated loading, stale/warming/401 states, host progress clamp and byte-only network, exact ref+image ID scan labels, partial Compose updates/self protection, cleanup object confirmation and unknown states, registry URLs/response guards, feature CSS')
} finally {
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else delete globalThis.window
}
