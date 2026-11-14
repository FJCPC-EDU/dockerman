import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
function load(path, imports = {}) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((name) => name in imports ? imports[name] : require(name), module, module.exports)
  return module.exports
}
const apiModule = load('api.ts', { './dashboard-cache': { clearDashboardCache() {} } })
const lib = load('lib.ts', { './api': apiModule })
const StateBlock = () => null
const table = load('components/DataTable.tsx', { './StateBlock': { default: StateBlock, classifyError: () => 'error' } }).default
const StatusTag = load('components/StatusTag.tsx').default
const Dummy = () => null
const Copyable = ({ value }) => React.createElement('span', { className: 'copyable' }, value)
const makeRow = (id, state = 'running', protectedContainer = false) => ({ id, short_id: id, name: `fixture-${id}`, image: 'fixture/image:latest', image_id: '', state, status: state, health: '', created: 1, project: '', service: '', ports: [], protected: protectedContainer })
let list = { data: { connected: true, error: '', containers: [makeRow('self', 'running', true), ...['a/b', 'b', 'c', 'd', 'e', 'f'].map((id) => makeRow(id)), makeRow('stopped', 'exited'), makeRow('paused', 'paused')] }, error: null, loading: false, reload() {} }
const sample = { available: true, cpu_percent: 12.5, mem_bytes: 1024, mem_limit: 4096, net_rx: 2048, net_tx: 3072, io_read: 4096, io_write: 5120 }
const slots = [], requests = [], posts = [], timers = new Map()
let cursor = 0, pendingEffects = [], tree, now = 0, nextTimer = 0, active = 0, maxActive = 0, writes = 0
const hooks = {
  useState(initial) {
    const i = cursor++
    if (!slots[i]) slots[i] = { value: typeof initial === 'function' ? initial() : initial }
    return [slots[i].value, (next) => { writes++; slots[i].value = typeof next === 'function' ? next(slots[i].value) : next }]
  },
  useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { current: initial }; return slots[i] },
  useEffect(effect, deps) {
    const i = cursor++, previous = slots[i]
    if (!previous || deps.some((v, j) => !Object.is(v, previous.deps[j]))) pendingEffects.push(() => { previous?.cleanup?.(); slots[i] = { deps, effect, cleanup: effect() } })
  },
}
const api = {
  get(path) {
    const match = path.match(/^\/api\/containers\/([^/]+)\/stats$/)
    assert.ok(match, `Only container stats GETs are expected: ${path}`)
    active++; maxActive = Math.max(maxActive, active)
    let resolve, reject
    const promise = new Promise((a, b) => { resolve = a; reject = b }).finally(() => { active-- })
    requests.push({ id: decodeURIComponent(match[1]), resolve, reject, settled: false })
    return promise
  },
  post(path, body) { posts.push({ path, body }); return Promise.resolve({ ok: true, error: '' }) },
}
const Page = load('pages/Containers.tsx', {
  react: hooks,
  'react-router-dom': { Link: ({ to, children }) => React.createElement('a', { href: to }, children), useSearchParams: () => [new URLSearchParams()] },
  '../api': { ...apiModule, api }, '../lib': { ...lib, useLoad: () => list, notify() {} },
  '../components/DataTable': { default: table }, '../components/StatusTag': { default: StatusTag }, '../components/Copyable': { default: Copyable },
  '../components/Drawer': { default: Dummy, DetailRow: Dummy, DetailSection: Dummy }, '../components/ConfirmDialog': { default: Dummy },
  '../components/StateBlock': { default: StateBlock, classifyError: () => 'error' }, './containers.css': {},
}).default
function render() { cursor = 0; pendingEffects = []; tree = Page(); for (const run of pendingEffects) run(); return tree }
function children(node) { return React.Children.toArray(node?.props?.children) }
function tables() { return children(tree).flatMap(children).filter((node) => node.type === table) }
function cell(key, row) { return tables()[1].props.columns.find((c) => c.key === key).render(row) }
function actions(row) { return tables()[0].props.columns.find((c) => c.key === 'actions').render(row) }
function buttons(node) { return children(node).flatMap((child) => child.type === 'button' ? [child] : buttons(child)) }
function text(node) { return renderToStaticMarkup(React.createElement(React.Fragment, null, node)) }
async function flush() { for (let i = 0; i < 30; i++) await Promise.resolve() }
async function advance(ms) {
  now += ms
  for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); void timer.fn() }
  await flush()
}
async function settle(request, value = sample, error) { request.settled = true; if (error) request.reject(error); else request.resolve(value); await flush() }
async function finishRound(overrides = {}) {
  while (active) { const request = requests.find((r) => !r.settled); await settle(request, overrides[request.id] ?? sample) }
}
const originalWindow = globalThis.window
try {
  globalThis.window = { setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, { fn, at: now + delay }); return id }, clearTimeout(id) { timers.delete(id) } }
  render()
  for (const slot of slots) if (slot?.effect) slot.cleanup?.()
  for (const slot of slots) if (slot?.effect) slot.cleanup = slot.effect()
  assert.equal(requests.length, 0, 'StrictMode replay must cancel the first scheduled start')
  assert.equal(tables().length, 2, 'Stats are below the list by default')
  assert.equal(cell('cpu', list.data.containers[7]), '未知')
  assert.match(text(cell('sample', list.data.containers[7])), /暂不可用/)
  assert.deepEqual(buttons(actions(list.data.containers[1])).map((b) => b.props.children), ['详情', '日志', '停止', '重启', '删除'])
  assert.deepEqual(buttons(actions(list.data.containers[7])).map((b) => b.props.children), ['详情', '日志', '启动', '重启', '删除'])
  assert.deepEqual(buttons(actions(list.data.containers[0])).map((b) => b.props.children), ['详情', '日志'])
  buttons(actions(list.data.containers[1])).find((b) => b.props.children === '删除').props.onClick()
  render()
  const confirm = children(tree).find((node) => node.props?.spec)?.props
  assert.ok(confirm.spec.deletesData && confirm.spec.title.includes('强制删除'))
  assert.equal(posts.length, 0, 'Opening deletion confirmation does not mutate anything')
  confirm.onCancel(); render()
  await advance(0)
  assert.equal(active, 4)
  assert.equal(requests.length, 4, 'Exactly one StrictMode round starts')
  await finishRound({ b: { ...sample, available: false, error: 'unavailable fixture' } })
  assert.equal(requests.length, 7)
  assert.ok(requests.some((r) => r.id === 'self') && requests.some((r) => r.id === 'a/b'))
  assert.ok(requests.every((r) => !['stopped', 'paused'].includes(r.id)))
  render()
  assert.equal(cell('cpu', list.data.containers[0]), '12.50%')
  assert.equal(cell('cpu', list.data.containers[2]), '未知')
  assert.match(text(cell('memory', list.data.containers[0])), /25\.0%/)
  assert.match(text(cell('sample', list.data.containers[2])), /unavailable fixture/)
  const timerIds = [...timers.keys()]
  list = { ...list, loading: true, data: { ...list.data, containers: list.data.containers.map((c) => ({ ...c })).reverse() } }
  render()
  assert.deepEqual([...timers.keys()], timerIds, 'Render/array identity/list order must not restart polling')
  await advance(2999); assert.equal(requests.length, 7)
  await advance(1); assert.equal(requests.length, 11)
  const failed = requests.find((r) => !r.settled && r.id === 'self')
  await settle(failed, null, new Error('failed fixture'))
  render()
  const self = list.data.containers.find((c) => c.id === 'self')
  assert.equal(cell('cpu', self), '12.50%')
  assert.match(text(cell('sample', self)), /旧快照.*failed fixture/)
  const beforeChange = requests.length
  list = { ...list, loading: false, data: { ...list.data, containers: list.data.containers.filter((c) => c.id !== 'b').map((c) => c.id === 'self' ? { ...c, state: 'exited' } : c).concat(makeRow('new')) } }
  render(); render()
  assert.match(text(cell('sample', { ...self, state: 'exited' })), /旧快照.*暂不可用/)
  await advance(0)
  assert.equal(requests.length, beforeChange, 'Replacement round waits for all cancelled requests')
  const oldPending = requests.filter((r) => !r.settled)
  for (const request of oldPending) await settle(request, { ...sample, cpu_percent: 99 })
  assert.equal(requests.length, beforeChange + 4)
  render()
  assert.equal(cell('cpu', { ...self, state: 'exited' }), '12.50%', 'Cancelled responses must not overwrite snapshots')
  await finishRound()
  assert.ok(requests.some((r) => r.id === 'new'))
  list = { ...list, error: new apiModule.ApiError(503, 'offline fixture') }
  render(); render()
  assert.equal(timers.size, 0)
  assert.match(text(cell('sample', list.data.containers.find((c) => c.id === 'new'))), /旧快照.*暂不可用/)
  const beforeOffline = requests.length
  await advance(10000); assert.equal(requests.length, beforeOffline)
  list = { ...list, error: null }; render(); await advance(0)
  assert.equal(active, 4)
  for (const slot of slots) slot?.cleanup?.()
  const beforeUnmount = requests.length, writesBeforeUnmount = writes
  await finishRound(); await advance(10000)
  assert.equal(requests.length, beforeUnmount)
  assert.equal(writes, writesBeforeUnmount, 'Unmount discards replies and stops timers/queued work')
  assert.equal(timers.size, 0)
  assert.equal(maxActive, 4, 'Four-request cap also holds during list replacement')
} finally { if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow }

const css = readFileSync(new URL('styles.css', import.meta.url), 'utf8') + readFileSync(new URL('pages/containers.css', import.meta.url), 'utf8')
require('postcss').parse(css)
const browserPath = new URL('../../.toolchain/browser-tool/node_modules/playwright/index.mjs', import.meta.url)
if (existsSync(browserPath)) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = fileURLToPath(new URL('../../.toolchain/browsers', import.meta.url))
  const { chromium } = await import(browserPath.href)
  const browser = await chromium.launch({ headless: true })
  try {
    for (const width of [1440, 395]) {
      const page = await browser.newPage({ viewport: { width, height: 960 } })
      await page.route('**/*', (route) => route.abort())
      await page.setContent(`<style>${css}</style>${renderToStaticMarkup(tree)}`)
      const geometry = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth, wrap: [...document.querySelectorAll('.container-actions')].map((el) => getComputedStyle(el).flexWrap), rows: [...document.querySelectorAll('.container-actions')].map((el) => [...el.querySelectorAll('button')].map((b) => b.getBoundingClientRect().top)) }))
      assert.ok(geometry.document <= width && geometry.body <= width, `Overflow at ${width}: ${JSON.stringify(geometry)}`)
      assert.ok(geometry.wrap.every((v) => v === 'nowrap'))
      assert.ok(geometry.rows.every((tops) => tops.every((top) => top === tops[0])), 'Operation buttons stay on one row')
      console.log(`PASS: local static DOM width ${width}, document/body ${geometry.document}/${geometry.body}, operation rows single-line`)
      await page.close()
    }
  } finally { await browser.close() }
} else console.log('SKIP: optional local Chromium layout check; .toolchain browser tool is absent')
console.log('PASS: default stats, action/protection/confirmation, real/unknown values, StrictMode, four-worker cap, 3s cadence, stable renders, replacement/disconnect/unmount cleanup, retained stale/error snapshots; no network mutations')
