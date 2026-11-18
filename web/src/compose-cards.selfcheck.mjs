import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url), ts = require('typescript'), React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
function load(path, imports = {}) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((name) => name in imports ? imports[name] : require(name), module, module.exports)
  return module.exports
}
const apiModule = load('api.ts', { './dashboard-cache': { clearDashboardCache() {} } }), lib = load('lib.ts', { './api': apiModule })
const Dummy = () => null, DataTable = () => null, Drawer = () => null, Modal = () => null, LogPanel = () => null, ConfirmDialog = () => null
const Copyable = ({ value }) => React.createElement('span', { 'data-copy-value': value }, value)
const Link = ({ to, children, ...props }) => React.createElement('a', { ...props, href: to }, children)
const project = (dir, name = dir) => ({ dir, path: `/fixtures/${dir}`, files: { mains: ['compose.yml'], overrides: ['override.yml'], selected: ['compose.yml'], profile: [], project: name }, running: 1, total: 1, services: 1, status: 'running', issue: '', last_op: '' })
const row = (id, name, state = 'running', protectedContainer = false) => ({ id, short_id: id, name: id, image: 'fixture/image:stable', image_id: '', state, status: state, health: '', created: 1, project: name, service: id, ports: [], protected: protectedContainer })
const stats = (cpu = 150) => ({ available: true, cpu_percent: cpu, mem_bytes: 1024, mem_limit: 4096, net_rx: 2000, net_tx: 3000, io_read: 4000, io_write: 5000 })
const children = (node) => React.Children.toArray(node?.props?.children), walk = (node) => !React.isValidElement(node) ? [] : [node, ...children(node).flatMap(walk)]
const settle = async () => { for (let i = 0; i < 15; i++) await Promise.resolve() }
function harness() {
  const projects = [project('directory-a', 'alpha'), project('directory-b', 'beta'), project('self-dir', 'dockerman')]
  const loads = [
    { data: { projects, root: '/fixtures' } }, { data: { projects: [], scanning: false, last_scan_at: null, next_scan_at: null } }, { data: null },
    { data: { files: [{ name: '.env', size: 5, modified: 1, sensitive: true }] } }, { data: { backups: ['compose.yml.bak'] } },
  ].map((value) => ({ ...value, error: null, loading: false, reloads: 0, reload() { this.reloads++ }, setData(data) { this.data = data } }))
  const slots = [], requests = [], posts = [], pending = [], notices = [], timers = new Map()
  let cursor = 0, loadIndex = 0, effects = [], tree, clock = 0, timerId = 0, active = 0, maxActive = 0, mounted = true, lateWrites = 0
  const hooks = {
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: initial }; return [slots[i].value, (next) => { if (!mounted) lateWrites++; slots[i].value = typeof next === 'function' ? next(slots[i].value) : next }] },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { current: initial }; return slots[i] },
    useEffect(effect, deps) { const i = cursor++, previous = slots[i]; if (!previous?.deps || deps.some((value, j) => !Object.is(value, previous.deps[j]))) effects.push(() => { previous?.cleanup?.(); slots[i] = { deps, cleanup: effect() } }) },
  }
  const windowBefore = globalThis.window
  globalThis.window = { setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, due: clock + ms, ms }); return id }, clearTimeout(id) { timers.delete(id) } }
  const h = {
    projects, loads, requests, posts, pending, notices, timers, params: new URLSearchParams(), rows: [], response: null,
    receipt: { run_id: 71 }, putError: null, logsResponse: null, portCalls: [],
    render() { cursor = 0; loadIndex = 0; effects = []; tree = module.default(); for (const effect of effects) effect(); return tree },
    nodes() { return walk(tree) }, table() { return walk(tree).find((n) => n.type === DataTable) }, log() { return this.nodes().find((n) => n.type === LogPanel) },
    footer(p = projects[0]) { return this.table().props.cardFooter(p) }, markup(p = projects[0]) { return renderToStaticMarkup(this.footer(p)) },
    branch(id, p = projects[0]) { return walk(this.footer(p)).find((n) => n.props['data-container-id'] === id) }, markupRow(id, p = projects[0]) { return renderToStaticMarkup(this.branch(id, p)) },
    button(p, text) { return walk(this.footer(p)).find((n) => n.type === 'button' && n.props.children === text) },
    logButton(p = projects[0]) { return walk(this.footer(p)).find((n) => n.type === 'button' && n.props['aria-label'] === `${p.files?.project || p.dir} 日志窗`) },
    runSlot(p = projects[0]) { return walk(this.footer(p)).find((n) => n.props.className === 'compose-run-slot') },
    select(p, value) { walk(this.footer(p)).find((n) => n.type === 'select').props.onChange({ target: { value } }); this.render() },
    execute(p = projects[0]) { this.button(p, '执行').props.onClick() },
    async flush() { await settle(); this.render(); await settle(); this.render() },
    async tick(ms) { clock += ms; for (const [id, timer] of [...timers]) if (timer.due <= clock) { timers.delete(id); timer.fn() } await this.flush() },
    resolve(value = stats(), predicate = () => true) { const selected = pending.filter(predicate); for (const item of selected) { pending.splice(pending.indexOf(item), 1); item.done(value) } },
    async round(value = stats()) { while (pending.length) { this.resolve(value); await this.flush() } },
    replay() { for (const slot of slots) if (slot?.deps) { slot.cleanup?.(); slot.cleanup = null; slot.deps = null } this.render() },
    cleanup() { mounted = false; for (const slot of slots) slot?.cleanup?.(); if (windowBefore === undefined) delete globalThis.window; else globalThis.window = windowBefore },
    get maxActive() { return maxActive }, get active() { return active }, get lateWrites() { return lateWrites },
  }
  const api = {
    get(path) {
      requests.push(path)
      if (path === '/api/containers') return Promise.resolve(h.response ?? { connected: true, error: '', containers: h.rows })
      if (path.endsWith('/stats')) return new Promise((resolve, reject) => { active++; maxActive = Math.max(maxActive, active); pending.push({ path, done(value) { active--; value instanceof Error ? reject(value) : resolve(value) } }) })
      if (path === '/api/system') return Promise.resolve({ self_update: { container_id: 'self-id' } })
      if (path.includes('/file?')) return Promise.resolve({ name: '.env', content: path.includes('reveal=1') ? 'SECRET=real' : 'SECRET=***', hash: 'hash-one', sensitive: true, size: 11 })
      if (path.endsWith('/ps')) return Promise.resolve({ text: 'real ps output', services: [{ name: 'api', state: 'running' }] })
      if (path.includes('/logs')) return Promise.resolve(h.logsResponse ?? { text: 'real project log' })
      return Promise.resolve({ project: projects.find((p) => path.endsWith(p.dir)) ?? projects[0], services: [] })
    },
    post(path, body) { posts.push({ path, body }); return Promise.resolve(path.endsWith('/op') ? h.receipt : { ok: true }) },
    put(path, body) { posts.push({ path, body }); return h.putError ? Promise.reject(h.putError) : Promise.resolve({ hash: 'hash-two', backup: 'backup' }) },
  }
  const module = load('pages/Compose.tsx', {
    react: hooks, 'react-router-dom': { Link, useSearchParams: () => [h.params] }, '../api': { ...apiModule, api },
    '../lib': { ...lib, useLoad: () => loads[loadIndex++], useInterval() {}, notify(message, tone) { notices.push({ message, tone }) } },
    './Containers': { containerPortMappings(ports = []) { h.portCalls.push(ports); return ports.map(() => 'fixture-port-mapping') } },
    './enhancements.css': {}, './compose-cards.css': {}, '../components/DataTable': { default: DataTable }, '../components/StatusTag': { default: Dummy }, '../components/Copyable': { default: Copyable },
    '../components/Drawer': { default: Drawer, DetailRow: Dummy, DetailSection: Dummy }, '../components/Modal': { Modal, Field: Dummy }, '../components/ConfirmDialog': { default: ConfirmDialog }, '../components/LogPanel': { default: LogPanel }, '../components/StateBlock': { default: Dummy, classifyError: () => 'error' },
  })
  return { h, module }
}
const { h, module } = harness()
const a = h.projects[0], exactRows = [row('a1', 'alpha'), row('a2', 'alpha'), row('near', 'alpha-extra'), row('path', a.path), row('other', 'directory-a'), row('b1', 'beta'), row('stop', 'alpha', 'exited')]
assert.deepEqual(module.composeProjectContainers(a, exactRows).map((c) => c.id), ['a1', 'a2', 'stop'])
assert.deepEqual(module.composeProjectContainers(a, [...exactRows].reverse()).map((c) => c.id), ['stop', 'a2', 'a1'], 'Association preserves inventory order and exact labels')
assert.deepEqual(module.composeProjectContainers(project('directory-a', ''), exactRows).map((c) => c.id), ['other'])
assert.equal(module.sumComposeStats, undefined, 'Project totals are removed, not retained as dead helpers')
const fresh = module.composeResourceSnapshot(exactRows[0], { sample: stats(160), error: '' }, 100)
assert.equal(fresh.sample.cpu_percent, 160); assert.equal(fresh.sample.net_rx, 2000); assert.equal(fresh.stale, false); assert.equal(fresh.sampledAt, 100)
const other = module.composeResourceSnapshot(exactRows[1], { sample: stats(130), error: '' }, 110)
assert.equal(other.sample.cpu_percent, 130, 'Each container retains its own sample, rather than a project sum')
const failed = module.composeResourceSnapshot(exactRows[0], { sample: null, error: 'timeout' }, 200, fresh)
assert.equal(failed.sample, fresh.sample); assert.equal(failed.sampledAt, 100); assert.equal(failed.error, 'timeout'); assert.equal(failed.stale, true)
assert.equal(module.composeResourceSnapshot(exactRows[1], undefined, 200, fresh).sample, null, 'A different container never inherits a sibling snapshot')
assert.equal(module.composeResourceSnapshot({ ...exactRows[0], state: 'exited' }, undefined, 200, fresh).sample, null)
assert.equal(module.composeResourceSnapshot({ ...exactRows[0], id: 'replacement' }, undefined, 200, fresh).sample, null)
assert.equal(module.composeResourceSnapshot(exactRows[0], { sample: { ...stats(), available: false, cpu_percent: 0 }, error: '' }, 100).sample, null, 'Unavailable API placeholder zeros are ignored')
assert.equal(module.composeResourceSnapshot(exactRows[0], { sample: { ...stats(), error: 'unavailable' }, error: '' }, 100).sample, null)
const zero = module.composeResourceSnapshot(exactRows[0], { sample: { ...stats(0), net_rx: 0, mem_bytes: 0 }, error: '' }, 100)
assert.equal(lib.fmtPercent(zero.sample.cpu_percent, 2), '0.00%'); assert.equal(lib.fmtBytes(zero.sample.mem_bytes), '0 B')
for (const value of [null, NaN, -1, Infinity, '2', undefined]) {
  const sample = module.composeResourceSnapshot(exactRows[0], { sample: { ...stats(), cpu_percent: value, net_rx: value }, error: '' }, 100).sample
  assert.equal(lib.fmtPercent(sample.cpu_percent, 2), '未知'); assert.equal(lib.fmtBytes(sample.net_rx), '未知')
}
assert.equal(module.isSelfProject(h.projects[2], [row('self-id', 'dockerman')], 'self-id'), true)
const context = { id: 71, dir: a.dir, op: 'config' }
for (const status of ['success', 'failure', 'canceled', 'interrupted']) assert.equal(module.isComposeRunTerminal({ id: 71, target: a.dir, kind: 'compose_config', status }, context), true)
for (const run of [{ id: 72 }, { target: 'other' }, { kind: 'compose_up' }, { status: 'running' }, { status: 'unknown' }]) assert.equal(module.isComposeRunTerminal({ id: 71, target: a.dir, kind: 'compose_config', status: 'success', ...run }, context), false)
assert.equal(module.isComposeRunTerminal({ id: 71, target: a.dir, kind: 'compose_config', status: 'success' }, null), false)

h.rows = [...Array.from({ length: 5 }, (_, i) => row(`a${i + 1}`, 'alpha')), row('b1', 'beta'), row('b2', 'beta'), row('self-id', 'dockerman', 'exited', true), row('stop', 'alpha', 'exited'), row('unrelated', 'alpha-extra')]
h.rows[0].ports = [{ host_ip: '0.0.0.0', host_port: 8080, container_port: 80, protocol: 'tcp' }]
h.render(); h.replay(); assert.equal(h.requests.length, 0, 'StrictMode replay cancels the first list timer')
assert.equal(h.table().props.onRowClick, undefined, 'No selected-project workspace is required')
assert.equal(h.log().props.runId, null); assert.equal(h.log().props.mount, null); assert.equal(h.runSlot(), undefined)
assert.match(h.markup(), /正在读取项目容器/); assert.doesNotMatch(h.markup(), /0\.00%/)
await h.tick(0); assert.equal(h.requests.filter((p) => p === '/api/containers').length, 1); assert.equal(h.active, 4)
assert.match(h.markupRow('a1'), /CPU <strong>未知/)
await h.round(); assert.equal(h.maxActive, 4); assert.equal(h.requests.filter((p) => p.endsWith('/stats')).length, 7)
const branches = walk(h.footer()).filter((n) => n.props['data-container-id'])
assert.deepEqual(branches.map((n) => n.props['data-container-id']), ['a1', 'a2', 'a3', 'a4', 'a5', 'stop'])
assert.deepEqual(children(h.footer()).map((n) => n.props.className), ['compose-card-actions', 'compose-containers', 'compose-console-grid'], 'Container tree precedes the consoles inside the same card')
assert.equal(walk(h.footer()).find((n) => n.props.className === 'compose-containers').props.open, true)
for (const branch of branches) { assert.equal(walk(branch).find((n) => n.props.className === 'compose-container').props.open, true); assert.equal(walk(branch).filter((n) => n.props.className === 'compose-card-line').length, 1) }
assert.match(h.markupRow('a1'), /150\.00%/); assert.match(h.markupRow('a2'), /150\.00%/); assert.doesNotMatch(h.markup(), /750\.00%/)
assert.match(h.markupRow('a1'), /网络 ↓ \/ ↑/); assert.match(h.markupRow('a1'), /I\/O 读 \/ 写/); assert.ok(h.markupRow('a1').includes(`${lib.fmtBytes(1024)} / ${lib.fmtBytes(4096)}`))
assert.match(h.markupRow('a1'), /fixture\/image:stable/); assert.match(h.markupRow('a1'), /fixture-port-mapping/); assert.ok(h.portCalls.includes(h.rows[0].ports), 'Compose reuses the container port helper')
assert.equal(walk(h.branch('a1')).find((n) => n.type === Link).props.to, '/containers?id=a1')
assert.equal(walk(h.footer()).filter((n) => n.props.className === 'compose-card-line').length, 6, 'Resources exist only within each container branch')
assert.doesNotMatch(h.requests.join('\n'), /\/api\/compose\/projects\//, 'Statistics never fetch per-project details')
assert.equal([...h.timers.values()].filter((t) => t.ms === 3000).length, 1)
await h.tick(2999); assert.equal(h.pending.length, 0); await h.tick(1); assert.equal(h.active, 4)
h.resolve(stats(333), (item) => item.path.includes('/a1/')); h.resolve({ ...stats(), available: false, cpu_percent: 0 }, (item) => item.path.includes('/a2/')); await h.flush()
assert.match(h.markupRow('a1'), /150\.00%/, 'A completed worker does not publish before the whole round settles')
assert.equal([...h.timers.values()].filter((t) => t.ms === 3000).length, 0, 'The next poll is scheduled only after settlement')
await h.round(); assert.match(h.markupRow('a1'), /333\.00%/); assert.doesNotMatch(h.markupRow('a1'), /旧快照/)
assert.match(h.markupRow('a2'), /旧快照.*采样失败/); assert.match(h.markupRow('a2'), /150\.00%/); assert.doesNotMatch(h.markupRow('a3'), /旧快照/)
await h.tick(3000); h.resolve({ ...stats(), cpu_percent: null }, (item) => item.path.includes('/a2/')); await h.flush(); await h.round()
assert.match(h.markupRow('a2'), /CPU <strong>未知/); assert.match(h.markupRow('a2'), /部分指标未知/); assert.doesNotMatch(h.markupRow('a2'), /旧快照/)
const columns = h.table().props.columns
assert.deepEqual(columns.map((c) => c.key), ['dir', 'update', 'files', 'status'], 'Removed project-summary columns stay removed; update is independent')
assert.equal(columns[0].hideCardLabel, true); assert.equal(renderToStaticMarkup(columns[0].render(a)), '<strong>alpha</strong>', 'Project heading has only its name, no label/subtext/copy')
const tableModule = load('components/DataTable.tsx', { './data-table.css': {}, './StateBlock': { default: Dummy, classifyError: () => null } })
const html = renderToStaticMarkup(React.createElement(tableModule.default, h.table().props))
assert.equal((html.match(/class="data-card"/g) ?? []).length, 3); assert.equal((html.match(/class="data-card-footer"/g) ?? []).length, 3)
assert.match(html, /data-row-key="directory-a"/); assert.match(html, /aria-label="排序字段"/); assert.match(html, /<dt>更新<\/dt>/)
const headers = [...html.matchAll(/<header class="data-card-header">([\s\S]*?)<\/header>/g)].map((m) => m[1])
assert.equal(headers.length, 3); assert.deepEqual(headers.map((header) => header.match(/<strong>([^<]+)<\/strong>/)?.[1]).sort(), ['alpha', 'beta', 'dockerman'])
for (const header of headers) assert.doesNotMatch(header, /data-card-label|text-muted|small|data-copy-value/)
assert.equal(walk(h.footer()).filter((n) => n.type === 'button' && n.props.children === '执行').length, 1, 'Compact operations retain a single execute button')
const selfSelect = walk(h.footer(h.projects[2])).find((n) => n.type === 'select')
assert.equal(children(selfSelect).find((n) => n.props.value === 'down').props.disabled, true)
assert.equal(children(selfSelect).find((n) => n.props.value === 'config').props.disabled, false)
assert.equal(children(selfSelect).find((n) => n.props.value === 'pull').props.disabled, false)
assert.equal(h.logButton().props['aria-expanded'], false); assert.doesNotMatch(h.markup(), /compose-project-logs/)

await h.tick(3000); assert.equal(h.active, 4)
h.rows = h.rows.map((c) => c.id === 'a1' ? { ...c, id: 'new-a1' } : c)
const beforeReplace = h.requests.length
h.nodes().find((n) => n.type === 'button' && n.props.children === '刷新列表').props.onClick(); h.render(); await h.tick(0)
assert.equal(h.requests.length, beforeReplace, 'Replacement waits for the entire old round, including requests')
h.resolve(new Error('old round failure')); await h.flush(); assert.equal(h.active, 4); assert.equal(h.maxActive, 4)
assert.ok(h.pending.some((item) => item.path.includes('/new-a1/'))); assert.equal(h.branch('a1'), undefined); assert.match(h.markupRow('new-a1'), /CPU <strong>未知/)
await h.round(); assert.match(h.markupRow('new-a1'), /150\.00%/)
h.response = { connected: false, error: 'offline fixture', containers: [] }
await h.tick(3000); assert.equal(h.active, 0); assert.match(h.markupRow('new-a1'), /旧快照/); assert.match(h.markupRow('new-a1'), /150\.00%/); assert.match(h.markup(), /归属暂不可用/)
h.response = null; await h.tick(3000); assert.equal(h.active, 4); assert.match(h.markupRow('new-a1'), /旧快照/, 'Recovery keeps old values marked stale until settlement'); await h.round(); assert.doesNotMatch(h.markupRow('new-a1'), /旧快照/)
h.response = { connected: true, error: '', containers: h.rows.map((c) => ({ ...c, state: 'exited' })) }
await h.tick(3000); assert.equal(h.active, 0); assert.match(h.markupRow('new-a1'), /非运行中/); assert.match(h.markupRow('new-a1'), /CPU <strong>未知/); assert.doesNotMatch(h.markup(), /150\.00%/)
h.response = { connected: true, error: '', containers: [row('duplicate', 'alpha'), row('duplicate', 'alpha')] }
await h.tick(3000); assert.match(h.markup(), /归属暂不可用/); assert.equal(h.active, 0)
h.response = null; await h.tick(3000); assert.equal(h.active, 4)
h.cleanup(); h.resolve(stats(999)); await settle(); assert.equal(h.lateWrites, 0, 'Logout/unmount drops old responses'); assert.equal(h.timers.size, 0)

const next = harness(), u = next.h; u.render()
assert.equal(u.log().props.runId, null); assert.equal(u.log().props.mount, null)
u.execute(); u.execute(); await u.flush(); assert.equal(u.posts.length, 1, 'Duplicate operation clicks use the pending ref guard')
let log = u.log(), reloads = u.loads[0].reloads
assert.equal(log.props.runId, 71); assert.equal(reloads, 0, 'A queued receipt is not a terminal success'); assert.ok(u.runSlot()); assert.equal(u.runSlot(u.projects[1]), undefined)
assert.equal(u.logButton().props['aria-expanded'], false); assert.ok(!u.requests.some((p) => p.includes('/logs')), 'Execution does not open or fetch the right-side logs')
const mount = { id: 'fixture-run-host' }; u.runSlot().ref(mount); u.render(); assert.equal(u.log().props.mount, mount)
// A null DOM ref is what collapse/filter/pagination sends; the page-level observer stays mounted.
u.runSlot().ref(null); u.button(u.projects[0], '收起').props.onClick(); u.render()
assert.equal(u.runSlot(), undefined); assert.equal(u.log().props.runId, 71); assert.equal(u.log().props.mount, null)
u.button(u.projects[0], '展开').props.onClick(); u.render(); assert.ok(u.runSlot())
u.runSlot().ref(mount); u.render(); u.runSlot().ref(null); u.render()
assert.equal(u.log().props.mount, null); assert.equal(u.nodes().filter((n) => n.type === LogPanel).length, 1, 'Filtered card leaves exactly one page-level tracker')
u.execute(u.projects[1]); await u.flush(); assert.equal(u.posts.length, 1, 'A running project prevents overlapping operations on another project')
for (const bad of [{ id: 72 }, { target: 'other' }, { kind: 'compose_up' }, { status: 'running' }, { status: 'unknown' }]) u.log().props.onDone({ id: 71, target: u.projects[0].dir, kind: 'compose_config', status: 'success', ...bad })
assert.equal(u.loads[0].reloads, reloads)
u.log().props.onDone({ id: 71, target: u.projects[0].dir, kind: 'compose_config', status: 'failure', error: 'fixture failure' }); u.render(); assert.equal(u.loads[0].reloads, reloads + 1)
u.log().props.onDone({ id: 71, target: u.projects[0].dir, kind: 'compose_config', status: 'success' }); assert.equal(u.loads[0].reloads, reloads + 1)
assert.ok(!u.requests.some((p) => p.includes('/logs')), 'A terminal result does not auto-open the right-side logs')
for (const run_id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) { const notices = u.notices.length; u.receipt = { run_id }; u.execute(); await u.flush(); assert.ok(u.notices.slice(notices).some((n) => n.message.includes('有效 run_id'))); assert.equal(u.log().props.runId, 71) }
u.select(u.projects[1], 'down'); u.execute(u.projects[1]); u.render()
let dialog = u.nodes().find((n) => n.type === ConfirmDialog); assert.equal(dialog.props.spec.deletesData, true); assert.match(dialog.props.spec.impact, /保留数据卷/)
const count = u.posts.length; dialog.props.onCancel(); u.render(); assert.equal(u.posts.length, count, 'Down is inert until confirmed')
u.receipt = { run_id: 73 }; u.execute(u.projects[1]); u.render(); u.nodes().find((n) => n.type === ConfirmDialog).props.onConfirm(); await u.flush()
assert.deepEqual(u.posts.at(-1), { path: '/api/compose/projects/directory-b/op', body: { op: 'down', tail: 200 } })
assert.equal(u.runSlot(), undefined); assert.ok(u.runSlot(u.projects[1]), 'Execution output belongs only to the accepted target card')
u.log().props.onDone({ id: 73, target: 'directory-b', kind: 'compose_down', status: 'canceled' }); u.render()
const countAfterDown = u.posts.length, runPosts = u.posts.filter((p) => p.path.endsWith('/op')).length
u.select(u.projects[1], 'ps'); u.execute(u.projects[1]); await u.flush()
assert.ok(u.nodes().some((n) => n.type === Drawer && n.props.open && n.props.title.includes('directory-b')))
assert.ok(u.requests.some((p) => p.endsWith('/directory-b/ps'))); assert.equal(u.posts.length, countAfterDown)
u.nodes().find((n) => n.type === Drawer && n.props.open && n.props.title.includes('directory-b')).props.onClose(); u.render()
u.select(u.projects[0], 'logs'); const reads = u.requests.length; assert.equal(u.logButton().props['aria-expanded'], false, 'Selecting logs alone is inert')
u.logButton().props.onClick(); u.logButton().props.onClick(); await u.flush(); assert.equal(u.requests.length, reads + 1)
assert.ok(u.requests.at(-1).includes('/directory-a/logs?tail=200')); assert.match(u.markup(), /real project log/); assert.match(u.markup(), /compose-project-logs/)
assert.equal(u.logButton().props['aria-expanded'], true); assert.equal(u.logButton(u.projects[1]).props['aria-expanded'], false)
assert.ok(!u.nodes().some((n) => n.type === Drawer && n.props.open), 'Logs are inline, while PS alone uses a Drawer'); assert.equal(u.posts.length, countAfterDown)
u.logButton().props.onClick(); u.render(); assert.equal(u.logButton().props['aria-expanded'], false); assert.doesNotMatch(u.markup(), /compose-project-logs/)
let resolveOldLog
u.logsResponse = new Promise((resolve) => { resolveOldLog = resolve }); u.logButton().props.onClick(); u.render(); u.logButton().props.onClick(); u.render()
u.logsResponse = { text: 'new beta log' }; u.logButton(u.projects[1]).props.onClick(); await u.flush(); resolveOldLog({ text: 'stale alpha log' }); await u.flush()
assert.equal(u.logButton().props['aria-expanded'], false); assert.match(u.markup(u.projects[1]), /new beta log/); assert.doesNotMatch(u.markup(u.projects[1]), /stale alpha log/, 'A closed old request never populates another project log pane')
u.logButton(u.projects[1]).props.onClick(); u.render(); u.logsResponse = null
u.select(u.projects[0], 'files'); u.execute(); u.render()
const fileTable = u.nodes().filter((n) => n.type === DataTable)[1]
fileTable.props.columns.find((c) => c.key === 'act').render(u.loads[3].data.files[0]).props.onClick(); await u.flush()
let editor = u.nodes().find((n) => n.type === Modal && n.props.open && n.props.title.includes('.env'))
const editorButton = (text) => walk(editor.props.footer).find((n) => n.type === 'button' && n.props.children === text)
assert.equal(editorButton('保存（仅配置，未部署）').props.disabled, true, 'Hidden .env placeholder text is never writable')
editorButton('显示敏感内容（reveal=1）').props.onClick(); await u.flush()
u.nodes().find((n) => n.type === 'textarea').props.onChange({ target: { value: 'SECRET=changed' } }); u.render()
u.putError = new apiModule.ApiError(409, 'fixture CAS conflict')
editor = u.nodes().find((n) => n.type === Modal && n.props.open && n.props.title.includes('.env')); editorButton('保存（仅配置，未部署）').props.onClick(); await u.flush()
assert.equal(u.posts.at(-1).body.baseHash, 'hash-one'); assert.equal(u.posts.at(-1).body.content, 'SECRET=changed'); assert.equal(u.nodes().find((n) => n.type === 'textarea').props.value, 'SECRET=changed')
assert.ok(u.nodes().some((n) => n.props.className === 'callout callout-danger')); assert.equal(u.posts.filter((p) => p.path.endsWith('/op')).length, runPosts)
editor = u.nodes().find((n) => n.type === Modal && n.props.open && n.props.title.includes('.env')); editorButton('关闭').props.onClick(); u.render()
dialog = u.nodes().find((n) => n.type === ConfirmDialog); assert.match(dialog.props.spec.title, /未保存/); dialog.props.onConfirm(); u.render()
u.select(u.projects[1], 'configure'); u.execute(u.projects[1]); u.render()
u.nodes().find((n) => n.props.id === 'cfg-profile').props.onChange({ target: { value: 'prod, worker' } }); u.render()
const cfg = u.nodes().find((n) => n.type === Modal && n.props.open && n.props.title.includes('文件组合'))
walk(cfg.props.footer).find((n) => n.type === 'button' && n.props.children === '保存文件组合（未部署）').props.onClick(); await u.flush()
assert.equal(u.posts.at(-1).path, '/api/compose/projects/directory-b/configure'); assert.deepEqual(u.posts.at(-1).body.profile, ['prod', 'worker']); assert.deepEqual(u.posts.at(-1).body.selected, ['compose.yml']); assert.equal(u.posts.at(-1).body.project, 'beta')
u.select(u.projects[0], 'files'); u.execute(); u.render(); u.nodes().find((n) => n.type === 'button' && n.props.children === '恢复配置').props.onClick(); u.render()
dialog = u.nodes().find((n) => n.type === ConfirmDialog); assert.equal(dialog.props.spec.deletesData, false); assert.match(dialog.props.spec.impact, /仅恢复配置/); dialog.props.onConfirm(); await u.flush()
assert.deepEqual(u.posts.at(-1), { path: '/api/compose/projects/directory-a/restore', body: { backup: 'compose.yml.bak' } }); assert.equal(u.posts.filter((p) => p.path.endsWith('/op')).length, runPosts, 'Configure/restore never deploy')
u.cleanup()
const late = harness().h; late.render(); let resolveReceipt
late.receipt = new Promise((resolve) => { resolveReceipt = resolve }); late.execute(); late.cleanup(); resolveReceipt({ run_id: 99 }); await settle(); assert.equal(late.lateWrites, 0, 'Unmount drops a late operation receipt')
const css = readFileSync(new URL('pages/compose-cards.css', import.meta.url), 'utf8')
require('postcss').parse(css)
assert.match(css, /\.compose-page \.compose-card-line[^}]*flex-wrap: nowrap[^}]*overflow-x: auto/)
assert.match(css, /\.compose-page \.data-card[^}]*border-width: 2px/)
assert.match(css, /\.compose-console-grid[^}]*repeat\(2, minmax\(0, 1fr\)\)/)
console.log('PASS: exact container association/tree/per-container resources; max4 atomic settled+3s/StrictMode/replacement/unmount; null/unavailable/own-stale snapshots; bare project heading/independent update; single execute/protection/terminal guards; page-level runMount; click-only inline logs/late responses; PS Drawer; .env/CAS/profiles/restore; memory-only fixture APIs')
