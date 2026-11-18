import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url), ts = require('typescript'), React = require('react')
const slots = [], timers = new Map(), gets = [], posts = [], done = [], latestDone = []
let cursor = 0, timerId = 0, writes = 0, canceled = 0
const hooks = {
  useState(value) { const i = cursor++; slots[i] ??= { value }; return [slots[i].value, (next) => { writes++; slots[i].value = typeof next === 'function' ? next(slots[i].value) : next }] },
  useRef(current) { const i = cursor++; return slots[i] ??= { current } },
  useEffect(effect, deps) { const i = cursor++, previous = slots[i]; if (!previous || deps.some((v, j) => !Object.is(v, previous.deps[j]))) { previous?.cleanup?.(); slots[i] = { deps, cleanup: effect() } } },
}
const originalWindow = globalThis.window
const run = (status, id = 71) => ({ id, task_id: null, source: 'manual', kind: 'compose_config', target: 'directory-a', status, started: 1, finished: status === 'running' ? null : 2, log: 'fixture log', error: '' })
let queue = [run('running'), run('success')]
class ApiError extends Error { constructor(status, message) { super(message); this.status = status } }
const api = { get(path) { gets.push(path); return Promise.resolve(queue.shift()) }, post(path) { posts.push(path); return Promise.resolve({ ok: true }) } }
const Dummy = () => null
const imports = {
  react: hooks, 'react-dom': { createPortal(panel, mount) { return { panel, mount } } }, '../api': { api, ApiError },
  '../lib': { fmtDuration: () => '', fmtTime: () => '', notify() {} }, './StateBlock': { default: Dummy, classifyError: (error) => error ? 'error' : null }, './StatusTag': { default: Dummy },
}
const code = ts.transpileModule(readFileSync(new URL('LogPanel.tsx', import.meta.url), 'utf8'), { fileName: 'LogPanel.tsx', compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText
const module = { exports: {} }
new Function('require', 'module', 'exports', code)((name) => name in imports ? imports[name] : require(name), module, module.exports)
let props = { runId: 71, mount: null, onDone: (r) => done.push(r), onCancel: () => canceled++ }
const render = () => { cursor = 0; return module.exports.default(props) }
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
const walk = (node) => !React.isValidElement(node) ? [] : [node, ...React.Children.toArray(node.props.children).flatMap(walk)]
const button = (panel, label) => walk(panel).find((n) => n.type === 'button' && n.props.children === label)
const tick = async () => { assert.equal(timers.size, 1); const [id, timer] = [...timers][0]; assert.equal(timer.ms, 1000); timers.delete(id); await timer.fn(); await flush() }
globalThis.window = { setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms }); return id }, clearTimeout(id) { timers.delete(id) } }
try {
  assert.equal(render(), null); await flush()
  assert.deepEqual(gets, ['/api/runs/71']); assert.equal(timers.size, 1); assert.equal(done.length, 0)
  props = { ...props, mount: { id: 'fixture-host' } }; let portal = render()
  assert.equal(portal.mount, props.mount); assert.equal(gets.length, 1, 'Attaching a card does not restart polling')
  button(portal.panel, '暂停滚动').props.onClick(); portal = render(); assert.ok(button(portal.panel, '恢复滚动'))
  const body = walk(portal.panel).find((n) => n.type === 'pre'), el = { scrollTop: 0, scrollHeight: 100 }
  body.ref(el); assert.equal(el.scrollTop, 0, 'Paused follow does not scroll')
  button(portal.panel, '取消执行').props.onClick(); await flush()
  assert.deepEqual(posts, ['/api/runs/71/cancel']); assert.equal(canceled, 1); assert.equal(done.length, 0, 'Cancel receipt is not a terminal result')
  props = { ...props, mount: null }; assert.equal(render(), null); assert.equal(timers.size, 1, 'Collapse/filter/pagination hides only the portal')
  await tick(); assert.equal(done.length, 1); assert.equal(done[0].status, 'success'); assert.equal(timers.size, 0)
  props = { ...props, mount: { id: 'restored-host' } }; portal = render()
  assert.ok(button(portal.panel, '恢复滚动')); assert.equal(gets.length, 2); assert.equal(done.length, 1, 'Remounting terminal output does not re-notify')
  props = { ...props, mount: undefined }; assert.equal(render().type, 'section', 'Existing callers without mount keep inline rendering')

  let resolveLate
  queue = [new Promise((resolve) => { resolveLate = resolve })]; props = { ...props, runId: 72, mount: null }; render()
  props = { ...props, runId: null }; assert.equal(render(), null); const beforeLate = writes
  resolveLate(run('success', 72)); await flush(); assert.equal(writes, beforeLate, 'Cleared run drops late responses'); assert.equal(done.length, 1)

  queue = [Promise.reject(new ApiError(503, 'fixture unavailable')), run('running', 73), run('failure', 73)]
  props = { ...props, runId: 73, mount: null }; render(); await flush()
  assert.equal(done.length, 1); assert.equal(timers.size, 1, 'Hidden fetch failures retry, rather than release the operation lock')
  await tick(); assert.equal(done.length, 1)
  props = { ...props, onDone: (r) => latestDone.push(r) }; assert.equal(render(), null)
  await tick(); assert.equal(done.length, 1); assert.deepEqual(latestDone.map((r) => [r.id, r.status]), [[73, 'failure']]); assert.equal(timers.size, 0, 'Latest callback fires once for the hidden terminal result')
  props = { ...props, mount: { id: 'new-host' } }; portal = render(); assert.ok(button(portal.panel, '恢复滚动'))
  button(portal.panel, '恢复滚动').props.onClick(); portal = render(); assert.ok(button(portal.panel, '暂停滚动'))
  walk(portal.panel).find((n) => n.type === 'pre').ref(el); assert.equal(el.scrollTop, 100)
  props = { ...props, runId: null }; assert.equal(render(), null); assert.equal(timers.size, 0)
  assert.deepEqual(gets, ['/api/runs/71', '/api/runs/71', '/api/runs/72', '/api/runs/73', '/api/runs/73', '/api/runs/73'])
  console.log('PASS: mount-null hidden polling; card attach/detach preserves timer/follow; cancel receipt stays active; hidden terminals exactly once/latest callback; retry; legacy inline callers; late response cleanup; memory-only APIs')
} finally {
  for (const slot of slots) slot?.cleanup?.()
  if (originalWindow === undefined) delete globalThis.window
  else globalThis.window = originalWindow
}
