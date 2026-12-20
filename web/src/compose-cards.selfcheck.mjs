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
const portLinks = load('pages/port-links.ts', { '../api': apiModule })
const Dummy = () => null, DataTable = () => null, Modal = () => null, LogPanel = () => null, ConfirmDialog = () => null
const Copyable = ({ value }) => React.createElement('span', { 'data-copy-value': value }, value)
const CopyText = ({ value, display, className }) => React.createElement('span', { className, 'data-copy-text': value }, display ?? value)
// Components kept as opaque elements: the assertions read their props, and the page-level
// ones (ProjectConsole / ProjectLogs / Copyable) are expanded so their real markup is reachable.
const LEAVES = new Set([DataTable, Modal, LogPanel, ConfirmDialog, Dummy])
const project = (dir, name = dir) => ({ dir, path: `/fixtures/${dir}`, files: { mains: ['compose.yml'], overrides: ['override.yml'], selected: ['compose.yml'], profile: [], project: name }, running: 1, total: 1, services: 1, status: 'running', issue: '', last_op: '' })
const row = (id, name, state = 'running', protectedContainer = false) => ({ id, short_id: id, name: id, image: 'fixture/image:stable', image_id: '', state, status: state, health: '', created: 1, project: name, service: id, ports: [], protected: protectedContainer })
const stats = (cpu = 150) => ({ available: true, cpu_percent: cpu, mem_bytes: Math.round(109.12 * 1024 ** 2), mem_limit: Math.round(31.13 * 1024 ** 3), net_rx: 2000, net_tx: 3000, io_read: 4000, io_write: 5000 })
const children = (node) => React.Children.toArray(node?.props?.children), walk = (node) => !React.isValidElement(node) ? [] : [node, ...children(node).flatMap(walk)]
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
function harness() {
  const projects = [project('directory-a', 'alpha'), project('directory-b', 'beta'), project('self-dir', 'dockerman')]
  // Compose.tsx reads exactly two lists: the project list and the image-update scan record.
  const loads = [
    { data: { projects, root: '/fixtures' } }, { data: { projects: [], scanning: false, last_scan_at: null, next_scan_at: null } },
  ].map((value) => ({ ...value, error: null, loading: false, reloads: 0, reload() { this.reloads++ }, setData(data) { this.data = data } }))
  const slots = [], childSlots = new Map(), requests = [], posts = [], pending = [], notices = [], timers = new Map(), lastRuns = {}
  let cursor = 0, currentPath = 'page', loadIndex = 0, effects = [], tree, clock = 0, timerId = 0, active = 0, maxActive = 0, mounted = true, lateWrites = 0
  const store = () => currentPath === 'page' ? slots : childSlots.get(currentPath) ?? childSlots.set(currentPath, []).get(currentPath)
  const allStores = () => [slots, ...childSlots.values()]
  const hooks = {
    useState(initial) { const s = store(), i = cursor++; if (!s[i]) s[i] = { value: initial }; return [s[i].value, (next) => { if (!mounted) lateWrites++; s[i].value = typeof next === 'function' ? next(s[i].value) : next }] },
    useRef(initial) { const s = store(), i = cursor++; if (!s[i]) s[i] = { current: initial }; return s[i] },
    useEffect(effect, deps) { const s = store(), i = cursor++, previous = s[i]; if (!previous?.deps || deps.some((value, j) => !Object.is(value, previous.deps[j]))) effects.push(() => { previous?.cleanup?.(); s[i] = { deps, cleanup: effect() } }) },
  }
  const windowBefore = globalThis.window
  globalThis.window = { setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, due: clock + ms, ms }); return id }, clearTimeout(id) { timers.delete(id) } }
  // Nested page components own their hook slots; the key prefers a stable prop so a
  // conditional callout appearing above the list cannot re-key a console's state.
  const instanceKey = (node, path) => {
    const props = node.props ?? {}, id = props.dir ?? props['aria-label'] ?? props.value ?? props.id ?? node.key
    return id === undefined || id === null ? `${path}|${node.type.name || 'anon'}` : `${node.type.name || 'anon'}|${String(id)}`
  }
  function expand(node, path) {
    if (Array.isArray(node)) return node.map((item, index) => expand(item, `${path}/${index}`))
    if (!React.isValidElement(node)) return node
    if (typeof node.type === 'function' && !LEAVES.has(node.type)) {
      const key = instanceKey(node, path), previousPath = currentPath, previousCursor = cursor
      currentPath = key; cursor = 0
      let rendered
      try { rendered = node.type(node.props) } finally { currentPath = previousPath; cursor = previousCursor }
      return expand(rendered, `${path}/${key}`)
    }
    const kids = children(node)
    if (!kids.length) return node
    const next = kids.map((kid, index) => expand(kid, `${path}/${index}`))
    // Keep untouched subtrees identical so single text children stay strings and keys stay original.
    return next.every((kid, index) => kid === kids[index]) ? node : React.cloneElement(node, { children: next })
  }
  const name = (p) => p.files?.project || p.dir
  const h = {
    projects, loads, requests, posts, pending, notices, timers, rows: [], response: null,
    receipt: { run_id: 71 }, putError: null, logsResponse: null, portCalls: [],
    render() {
      loadIndex = 0; currentPath = 'page'; cursor = 0; effects = []
      const page = module.default()
      for (const effect of effects) effect()
      let expanded = page
      for (let pass = 0; pass < 4; pass++) {
        effects = []
        expanded = expand(page, 'root')
        if (!effects.length) break
        for (const effect of effects) effect()
      }
      tree = expanded
      return tree
    },
    nodes() { return walk(tree) },
    table() { return this.nodes().find((n) => n.type === DataTable) },
    card(p = projects[0]) { return this.nodes().find((n) => n.type === 'article' && walk(n).some((c) => c.props['aria-label'] === `${name(p)} 操作`)) },
    pane(p, label) { return children(walk(this.card(p)).find((n) => n.props['aria-label'] === label))[0] },
    runPane(p = projects[0]) { return this.pane(p, `${p.dir} 执行窗`) },
    logPane(p = projects[0]) { return this.pane(p, `${name(p)} 日志窗`) },
    runSlot(p = projects[0]) { return walk(this.card(p)).find((n) => n.props.className === 'compose-run-slot') },
    logPanels() { return this.nodes().filter((n) => n.type === LogPanel) },
    logPanel(p = projects[0]) { return walk(this.card(p)).find((n) => n.type === LogPanel) },
    opButtons(p = projects[0]) { return children(walk(this.card(p)).find((n) => n.props.className === 'compose-card-actions')) },
    opButton(p, label) { return this.opButtons(p).find((b) => b.props.children === label) },
    op(p, label) { this.opButton(p, label).props.onClick() },
    markup(p = projects[0]) { return renderToStaticMarkup(this.card(p)) },
    pageMarkup() { return renderToStaticMarkup(tree) },
    branch(id) { return this.nodes().find((n) => n.props['data-container-id'] === id) },
    markupRow(id) { return renderToStaticMarkup(this.branch(id)) },
    async flush() { await settle(); this.render(); await settle(); this.render() },
    async tick(ms) { clock += ms; for (const [id, timer] of [...timers]) if (timer.due <= clock) { timers.delete(id); timer.fn() } await this.flush() },
    resolve(value = stats(), predicate = () => true) { const selected = pending.filter(predicate); for (const item of selected) { pending.splice(pending.indexOf(item), 1); item.done(value) } },
    async round(value = stats()) { while (pending.length) { this.resolve(value); await this.flush() } },
    replay() { for (const s of allStores()) for (const slot of s) if (slot?.deps) { slot.cleanup?.(); slot.cleanup = null; slot.deps = null } this.render() },
    cleanup() { mounted = false; for (const s of allStores()) for (const slot of s) slot?.cleanup?.(); if (windowBefore === undefined) delete globalThis.window; else globalThis.window = windowBefore },
    get maxActive() { return maxActive }, get active() { return active }, get lateWrites() { return lateWrites },
  }
  const api = {
    get(path) {
      requests.push(path)
      if (path === '/api/containers') return Promise.resolve(h.response ?? { connected: true, error: '', containers: h.rows })
      if (path === '/api/compose/projects') return Promise.resolve({ projects, root: '/fixtures' })
      if (path.endsWith('/stats')) return new Promise((resolve, reject) => { active++; maxActive = Math.max(maxActive, active); pending.push({ path, done(value) { active--; value instanceof Error ? reject(value) : resolve(value) } }) })
      if (path === '/api/system') return Promise.resolve({ self_update: { container_id: 'self-id' } })
      if (path.includes('/file?')) return Promise.resolve({ name: '.env', content: path.includes('reveal=1') ? 'SECRET=real' : 'SECRET=***', hash: 'hash-one', sensitive: true, size: 11 })
      if (path.includes('/logs')) return Promise.resolve(h.logsResponse ?? { text: 'real project log' })
      return Promise.resolve({ project: projects.find((p) => path.endsWith(p.dir)) ?? projects[0], services: [] })
    },
    post(path, body) { posts.push({ path, body }); return Promise.resolve(path.endsWith('/op') ? h.receipt : { ok: true }) },
    put(path, body) { posts.push({ path, body }); return h.putError ? Promise.reject(h.putError) : Promise.resolve({ hash: 'hash-two', backup: 'backup' }) },
  }
  const composeEditor = load('compose-editor.ts')
  const module = load('pages/Compose.tsx', {
    react: hooks, '../api': { ...apiModule, api },
    '../compose-editor': composeEditor,
    '../lib': { ...lib, useLoad: () => loads[loadIndex++], useInterval() {}, notify(message, tone) { notices.push({ message, tone }) } },
    './Containers': { containerPortMappings(ports = []) { h.portCalls.push(ports); return ports.map(() => 'fixture-port-mapping') } },
    './port-links': { ...portLinks, containerPortLinks() { return [] } },
    './compose-last-run': { useComposeLastRuns: () => ({ byDir: {}, reload() {}, setLatest(dir, id) { lastRuns[dir] = Math.max(lastRuns[dir] ?? 0, id) } }) },
    './enhancements.css': {}, './compose-cards.css': {}, '../components/DataTable': { default: DataTable }, '../components/StatusTag': { default: Dummy }, '../components/Copyable': { default: Copyable }, '../components/CopyText': { default: CopyText },
    '../components/Modal': { Modal, Field: Dummy }, '../components/ConfirmDialog': { default: ConfirmDialog }, '../components/LogPanel': { default: LogPanel }, '../components/StateBlock': { default: Dummy, classifyError: () => 'error' },
  })
  return { h, module }
}
const { h, module } = harness()
const a = h.projects[0], exactRows = [row('a1', 'alpha'), row('a2', 'alpha'), row('near', 'alpha-extra'), row('path', a.path), row('other', 'directory-a'), row('b1', 'beta'), row('stop', 'alpha', 'exited')]
assert.deepEqual(module.composeProjectContainers(a, exactRows).map((c) => c.id), ['a1', 'a2', 'stop'])
assert.deepEqual(module.composeProjectContainers(a, [...exactRows].reverse()).map((c) => c.id), ['stop', 'a2', 'a1'], 'Association preserves inventory order and exact labels')
assert.deepEqual(module.composeProjectContainers(project('directory-a', ''), exactRows).map((c) => c.id), ['other'])
assert.equal(module.sumComposeStats, undefined, 'Project totals are removed, not retained as dead helpers')
assert.equal(module.hasComposeUpdate({ update_available: true }), true); assert.equal(module.hasComposeUpdate({ images: [{ status: 'update' }] }), true)
assert.equal(module.hasComposeUpdate({ update_available: false, images: [{ status: 'current' }] }), false); assert.equal(module.hasComposeUpdate(undefined), false)
assert.equal(module.hasComposeUpdate({ images: [{ update_available: true }] }), true, 'Image-level update flags count as an available update')
assert.equal(module.hasComposeUpdate({ images: [{ status: 'unknown' }] }), false, 'Unknown image status is not an update')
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
assert.equal(lib.fmtPercent(zero.sample.cpu_percent, 2), '0.00%'); assert.equal(lib.fmtMemBytes(zero.sample.mem_bytes), '0.00MB')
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
assert.equal(h.table(), undefined, 'Project cards replace the selected-project table workspace')
assert.equal(h.logPanels().length, 0, 'No run tracker exists before an accepted run'); assert.equal(typeof h.runSlot().ref, 'function')
assert.match(h.markup(), /正在读取项目容器/); assert.doesNotMatch(h.markup(), /0\.00%/); assert.match(h.markup(), /暂无执行记录/)
assert.equal(h.runPane().props.open, false); assert.equal(h.logPane().props.open, false)
await h.tick(0); assert.equal(h.requests.filter((p) => p === '/api/containers').length, 1); assert.equal(h.active, 4)
assert.match(h.markupRow('a1'), /CPU <strong>未知/)
await h.round(); assert.equal(h.maxActive, 4); assert.equal(h.requests.filter((p) => p.endsWith('/stats')).length, 7)
const branches = walk(h.card()).filter((n) => n.props['data-container-id'])
assert.deepEqual(branches.map((n) => n.props['data-container-id']), ['a1', 'a2', 'a3', 'a4', 'a5', 'stop'])
assert.deepEqual(children(h.card()).map((n) => n.props.className), ['compose-project-head', 'compose-project-meta', 'compose-containers', 'compose-console-grid'], 'Heading and meta precede the container tree and the consoles inside the same card')
const group = children(walk(h.card()).find((n) => n.props.className === 'compose-containers'))[0]
assert.equal(group.props.className, 'compose-container-group'); assert.equal(group.props.open, true, 'The container tree is expanded by default')
for (const branch of branches) {
  const inside = walk(branch)
  assert.equal(inside.filter((n) => n.props.className === 'compose-container-info').length, 1, 'Each container branch owns one resource list')
  assert.equal(inside.filter((n) => typeof n.props.className === 'string' && n.props.className.startsWith('compose-resource-state')).length, 1, 'Each container branch owns one resource state line')
  assert.equal(walk(branch).filter((n) => n.props.className === 'compose-container-head').length, 1)
  assert.equal(inside.filter((n) => n.type === 'details').length, 0, 'Container branches are not separately collapsible')
}
assert.match(h.markupRow('a1'), /150\.00%/); assert.match(h.markupRow('a2'), /150\.00%/); assert.doesNotMatch(h.markup(), /750\.00%/)
const usageRow = h.markupRow('a1')
assert.equal(lib.fmtMemBytes(stats().mem_bytes), '109.12MB'); assert.equal(lib.fmtMemBytes(stats().mem_limit), '31.13GB')
assert.ok(usageRow.includes(`内存 <strong class="compose-memory-usage">${lib.fmtMemBytes(stats().mem_bytes)}</strong>`), 'Memory shows the usage alone, as one two-decimal value')
assert.ok(!usageRow.includes(lib.fmtMemBytes(stats().mem_limit)), 'The memory limit is not displayed')
assert.doesNotMatch(usageRow, /内存[^<]*\//, 'Memory never shows a usage / limit pair')
assert.match(h.markupRow('a1'), /title="CPU 使用率，多核可超过 100%"/)
assert.match(h.markupRow('a1'), /fixture\/image:stable/); assert.match(h.markupRow('a1'), /fixture-port-mapping/); assert.ok(h.portCalls.includes(h.rows[0].ports), 'Compose reuses the container port helper')
const portList = walk(h.branch('a1')).find((n) => n.props.className === 'mono compose-port-list')
assert.equal(children(portList).filter((n) => n.type === 'a').length, 0, 'Port mappings render as text when the host link helper yields nothing')
assert.equal(walk(h.card()).filter((n) => n.props.className === 'compose-resource-pair').length, 6, 'Resources live inside each container branch')
assert.equal(walk(h.card()).filter((n) => n.props.className === 'compose-resource-pill').length, 12)
assert.doesNotMatch(h.requests.join('\n'), /\/api\/compose\/projects\//, 'Statistics never fetch per-project details')
assert.equal([...h.timers.values()].filter((t) => t.ms === 3000).length, 1)
await h.tick(2999); assert.equal(h.pending.length, 0); await h.tick(1); assert.equal(h.active, 4)
h.resolve(stats(333), (item) => item.path.includes('/a1/')); h.resolve({ ...stats(), available: false, cpu_percent: 0 }, (item) => item.path.includes('/a2/')); await h.flush()
assert.match(h.markupRow('a1'), /150\.00%/, 'A completed worker does not publish before the whole round settles')
assert.equal([...h.timers.values()].filter((t) => t.ms === 3000).length, 0, 'The next poll is scheduled after settlement')
await h.round(); assert.match(h.markupRow('a1'), /333\.00%/); assert.doesNotMatch(h.markupRow('a1'), /旧快照/)
assert.match(h.markupRow('a2'), /旧快照.*采样失败/); assert.match(h.markupRow('a2'), /150\.00%/); assert.doesNotMatch(h.markupRow('a3'), /旧快照/)
await h.tick(3000); h.resolve({ ...stats(), cpu_percent: null }, (item) => item.path.includes('/a2/')); await h.flush(); await h.round()
assert.match(h.markupRow('a2'), /CPU <strong>未知/); assert.match(h.markupRow('a2'), /部分指标未知/); assert.doesNotMatch(h.markupRow('a2'), /旧快照/)
await h.tick(3000); h.resolve({ ...stats(), mem_limit: null }, (item) => item.path.includes('/a2/')); await h.flush(); await h.round()
assert.ok(h.markupRow('a2').includes('内存 <strong class="compose-memory-usage">109.12MB</strong>'), 'A missing limit leaves the usage untouched')
assert.doesNotMatch(h.markupRow('a2'), /部分指标未知/, 'A hidden limit is not reported as an unknown metric')

for (const p of h.projects) {
  const heading = walk(h.card(p)).find((n) => n.props.className === 'compose-project-title')
  assert.equal(children(heading)[0].type, 'strong'); assert.equal(children(heading)[0].props.children, p.files.project, 'Project heading carries its bare name')
  const metaRow = walk(h.card(p)).find((n) => n.props.className === 'compose-project-meta')
  assert.equal(children(metaRow).filter((n) => n.props?.['data-copy-text'] === p.path).length, 1, 'The click-to-copy path lives in the meta row, not in the heading')
  assert.equal(walk(h.card(p)).filter((n) => n.props.className === 'compose-card-actions').length, 1, 'Compact operations retain a single action group per project')
  assert.equal(h.opButtons(p).length, 6)
  assert.equal(h.logPane(p).props.open, false, 'Project logs stay collapsed until the pane is expanded')
}
assert.match(h.markup(), /（展开以读取日志）/); assert.ok(!h.requests.some((p) => p.includes('/logs')))

// 运行状态筛选：三个计数来自项目数据，切到「已停止」时给出可操作的空白说明
const chip = (label) => h.nodes().find((n) => n.type === 'button' && String(n.props.className || '').includes('segmented-item') && n.props.children === label)
assert.ok(chip('全部 3') && chip('运行中 3') && chip('已停止 0'), 'The project list exposes a running-state filter with counts')
assert.equal(chip('全部 3').props['aria-pressed'], true)
chip('已停止 0').props.onClick(); h.render()
assert.ok(!h.nodes().some((n) => n.type === 'article' && walk(n).some((c) => String(c.props['aria-label'] || '').includes('操作'))), 'A filter with no matches hides the project cards')
assert.ok(h.nodes().some((n) => n.type === 'empty-state' || n.type === 'span'), 'An empty filter shows an empty state')
chip('运行中 3').props.onClick(); h.render()
assert.ok(h.nodes().some((n) => n.type === 'article'), 'Switching back to a matching filter restores the cards')
assert.equal(chip('运行中 3').props['aria-pressed'], true)
chip('全部 3').props.onClick(); h.render()
const updateTags = () => h.projects.map((p) => { const tag = walk(h.card(p)).find((n) => typeof n.props.className === 'string' && n.props.className.includes('update-tag')); return [tag.type, tag.props.children] })
assert.deepEqual(updateTags(), [['span', '未扫描'], ['span', '未扫描'], ['span', '未扫描']], 'Without a scan record every project shows the unscanned tag')
h.loads[1].data = { projects: [{ dir: 'directory-a', update_available: true }, { dir: 'directory-b', update_available: null }, { dir: 'self-dir', images: [{ status: 'unknown' }] }], scanning: false, last_scan_at: null, next_scan_at: null }
h.render(); assert.deepEqual(updateTags(), [['span', '有更新'], ['span', '检查未知'], ['span', '检查未知']], 'Update state is evaluated per project')
assert.equal(walk(h.card()).find((n) => typeof n.props.className === 'string' && n.props.className.includes('update-tag')).props.disabled, undefined, 'The state tag only reports; the update runs from the action row')
h.loads[1].data = { projects: [], scanning: false, last_scan_at: null, next_scan_at: null }; h.render()
const selfButtons = h.opButtons(h.projects[2])
assert.deepEqual(selfButtons.map((b) => b.props.children), ['编辑', '删除项目', '清理', '启动', '停止', '强制更新'])
assert.deepEqual(selfButtons.map((b) => b.props.disabled), [false, true, true, true, true, true], 'Editing stays enabled on the DockerMan project itself')
assert.ok(selfButtons.slice(1).every((b) => b.props.title === 'DockerMan 自身项目已禁用'))
assert.ok(walk(h.card(h.projects[2])).some((n) => n.type === 'span' && n.props.children === 'DockerMan 自身'))
assert.ok(walk(h.branch('self-id')).some((n) => n.props.className === 'tag tag-warning' && n.props.children === 'DockerMan 自身 · 受保护'))
const postsBeforeSelf = h.posts.length
selfButtons[1].props.onClick(); await h.flush()
assert.equal(h.posts.length, postsBeforeSelf, 'A disabled destructive action still refuses when invoked')
assert.deepEqual(h.notices.at(-1), { message: 'DockerMan 自身项目请使用账户面板的更新入口；其它操作已禁用', tone: 'warning' })
assert.equal(h.nodes().find((n) => n.type === ConfirmDialog).props.spec, null, 'A refused self action never opens a confirmation')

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
assert.equal(u.logPanels().length, 0); assert.equal(typeof u.runSlot().ref, 'function')
assert.match(u.markup(), /暂无执行记录/); assert.equal(u.runPane().props.open, false); assert.equal(u.logPane().props.open, false)
assert.deepEqual(u.opButtons().map((b) => b.props.children), ['编辑', '删除项目', '清理', '启动', '停止', '强制更新'])
u.op(u.projects[0], '启动'); u.render()
assert.ok(u.opButtons().filter((b) => b.props.children !== '编辑').every((b) => b.props.disabled === true), 'A pending operation disables the other actions')
u.op(u.projects[0], '启动'); await u.flush(); assert.equal(u.posts.length, 1, 'Duplicate operation clicks use the pending guard')
assert.equal(u.logPanels().length, 0, 'A queued receipt waits for the run slot host element')
assert.match(u.markup(), /执行 ID 71/); assert.equal(u.runPane().props.open, true, 'An accepted run opens its own console'); assert.equal(u.logPane().props.open, false)
assert.ok(!u.requests.some((p) => p.includes('/logs')), 'Execution does not open or fetch the project logs')
assert.equal(u.loads[0].reloads, 0, 'A queued receipt is not a terminal success')
const mount = { id: 'fixture-run-host' }; u.runSlot().ref(mount); u.render()
assert.equal(u.logPanel().props.runId, 71); assert.equal(u.logPanel().props.mount, mount); assert.equal(u.logPanel().props.title, '执行 · alpha'); assert.equal(u.logPanel().props.compact, true)
u.runPane().props.onToggle({ currentTarget: { open: false } }); u.render(); assert.equal(u.runPane().props.open, false)
assert.equal(u.logPanels().length, 1, 'Collapsing the run pane keeps the page-level tracker mounted')
u.runPane().props.onToggle({ currentTarget: { open: true } }); u.render(); assert.equal(u.runPane().props.open, true)
u.runSlot().ref(null); u.render()
assert.equal(u.logPanels().length, 0, 'A null DOM ref unmounts the tracker without forgetting the run id'); assert.match(u.markup(), /执行 ID 71/)
u.runSlot().ref(mount); u.render(); assert.equal(u.logPanels().length, 1, 'A filtered card leaves exactly one page-level tracker')
u.op(u.projects[0], '停止'); u.render(); u.op(u.projects[1], '启动'); await u.flush()
assert.equal(u.posts.length, 3, 'Different projects can submit operations concurrently')
assert.equal(u.posts.at(-1).path, '/api/compose/projects/directory-b/op')
const projectReads = () => u.requests.filter((p) => p === '/api/compose/projects').length
const readsBeforeDone = projectReads()
for (const bad of [{ id: 72 }, { target: 'other' }, { kind: 'compose_up' }, { status: 'running' }, { status: 'unknown' }]) u.logPanel().props.onDone({ id: 71, target: u.projects[0].dir, kind: 'compose_config', status: 'success', ...bad })
u.logPanel().props.onDone({ id: 71, target: u.projects[0].dir, kind: 'compose_config', status: 'failure', error: 'fixture failure' })
u.logPanel().props.onDone({ id: 71, target: u.projects[0].dir, kind: 'compose_config', status: 'success' })
await u.flush()
assert.equal(projectReads(), readsBeforeDone + 7, 'Each completion re-reads the project list exactly once')
assert.equal(u.loads[0].reloads, 0, 'A completion refreshes through setData and the stats tick, not a list reload')
assert.equal(u.posts.length, 3, 'A completion never submits another operation')
assert.ok(!u.requests.some((p) => p.includes('/logs')), 'A terminal result does not auto-open the project logs')
assert.equal(u.logPanel().props.runId, 71)
for (const run_id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
  const seen = u.notices.length
  u.receipt = { run_id }; u.op(u.projects[0], '启动'); await u.flush()
  assert.ok(u.notices.slice(seen).some((n) => n.message.includes('有效 run_id')), `run_id ${run_id} is refused with a notice`)
  assert.equal(u.logPanel().props.runId, 71)
}
u.rows = [row('self-id', 'dockerman', 'exited', true)]
const postsBeforeSelfUpdate = u.posts.length
u.op(u.projects[2], '强制更新'); await u.flush()
assert.equal(u.posts.length, postsBeforeSelfUpdate, 'A self project never submits a forced update')
assert.deepEqual(u.notices.at(-1), { message: '此项目包含 DockerMan 自身，请使用右上角账户面板的「更新 DockerMan」入口', tone: 'warning' })
assert.match(u.pageMarkup(), /项目「self-dir」包含 DockerMan 自身/)
u.rows = [row('b1', 'beta')]; u.receipt = { run_id: 74 }
u.op(u.projects[1], '强制更新'); await u.flush()
assert.deepEqual(u.posts.at(-1), { path: '/api/compose/projects/directory-b/op', body: { op: 'update', tail: 200, confirm: false } })
assert.ok(u.requests.includes('/api/system'), 'A forced update re-reads ownership before submitting')
u.rows = []
u.op(u.projects[1], '删除项目'); u.render()
let dialog = u.nodes().find((n) => n.type === ConfirmDialog)
assert.equal(dialog.props.spec.deletesData, true); assert.match(dialog.props.spec.impact, /--volumes/); assert.match(dialog.props.spec.impact, /bind mount.*数据目录保留/); assert.equal(dialog.props.spec.confirmLabel, '彻底删除项目'); assert.equal(dialog.props.spec.objects[0], '项目 beta')
const count = u.posts.length
dialog.props.onCancel(); u.render(); assert.equal(u.posts.length, count, 'Down is inert until confirmed')
assert.equal(u.nodes().find((n) => n.type === ConfirmDialog).props.spec, null)
u.op(u.projects[1], '删除项目'); u.render(); u.receipt = { run_id: 73 }
u.nodes().find((n) => n.type === ConfirmDialog).props.onConfirm(); await u.flush()
assert.deepEqual(u.posts.at(-1), { path: '/api/compose/projects/directory-b/op', body: { op: 'delete', tail: 200, confirm: true } })
const mountB = { id: 'fixture-run-host-b' }; u.runSlot(u.projects[1]).ref(mountB); u.render()
assert.equal(u.logPanel(u.projects[0]).props.runId, 71); assert.equal(u.logPanel(u.projects[1]).props.runId, 73)
assert.equal(u.logPanel(u.projects[2]), undefined, 'Execution output belongs to the accepted target cards'); assert.equal(u.logPanels().length, 2)
const readsBeforeDown = projectReads()
u.logPanel(u.projects[1]).props.onDone({ id: 73, target: 'directory-b', kind: 'compose_down', status: 'canceled' }); await u.flush()
assert.equal(projectReads(), readsBeforeDown + 1)
const opPosts = u.posts.filter((p) => p.path.endsWith('/op')).length, reads = u.requests.length
assert.equal(u.logPane(u.projects[0]).props.open, false, 'An accepted run does not expand the log pane')
assert.ok(!u.requests.some((p) => p.includes('/logs')))
u.logPane(u.projects[0]).props.onToggle({ currentTarget: { open: true } }); u.render(); await u.flush()
assert.equal(u.requests.length, reads + 1)
assert.ok(u.requests.at(-1).includes('/directory-a/logs?tail=200')); assert.match(u.markup(u.projects[0]), /real project log/); assert.match(u.markup(u.projects[0]), /compose-project-logs/)
assert.equal(u.logPane(u.projects[0]).props.open, true); assert.equal(u.logPane(u.projects[1]).props.open, false)
assert.equal(u.posts.filter((p) => p.path.endsWith('/op')).length, opPosts)
u.logPane(u.projects[0]).props.onToggle({ currentTarget: { open: false } }); u.render(); assert.equal(u.logPane(u.projects[0]).props.open, false)
u.logPane(u.projects[0]).props.onToggle({ currentTarget: { open: true } }); u.render(); await u.flush()
assert.equal(u.requests.length, reads + 1, 'An already loaded log pane is not fetched again'); assert.match(u.markup(u.projects[0]), /real project log/)
let resolveOldLog
u.logsResponse = new Promise((resolve) => { resolveOldLog = resolve })
u.logPane(u.projects[1]).props.onToggle({ currentTarget: { open: true } }); u.render()
u.logPane(u.projects[1]).props.onToggle({ currentTarget: { open: false } }); u.render()
u.logsResponse = { text: 'new dockerman log' }
u.logPane(u.projects[2]).props.onToggle({ currentTarget: { open: true } }); u.render(); await u.flush()
resolveOldLog({ text: 'stale beta log' }); await u.flush()
assert.equal(u.logPane(u.projects[1]).props.open, false); assert.match(u.markup(u.projects[2]), /new dockerman log/)
assert.doesNotMatch(u.markup(u.projects[2]), /stale beta log/, 'A late log response never populates another project pane')
assert.match(u.markup(u.projects[1]), /stale beta log/, 'A late log response stays inside its own project pane')
u.logsResponse = null
u.projects[0].files.selected = ['.env']
u.op(u.projects[0], '编辑'); u.render(); await u.flush()
let editor = u.nodes().find((n) => n.type === Modal && n.props.open && n.props.title.includes('.env'))
assert.ok(editor, 'The edit action opens the project file editor')
assert.ok(u.requests.at(-1).includes('/api/compose/projects/directory-a/file?name=.env'))
const editorButton = (text) => walk(editor.props.footer).find((n) => n.type === 'button' && n.props.children === text)
assert.equal(editorButton('保存（仅配置，未部署）').props.disabled, true, 'Hidden .env placeholder text is never writable')
assert.equal(u.nodes().find((n) => n.type === 'textarea' && n.props.id === 'compose-file-content').props.disabled, true)
editorButton('显示敏感内容（reveal=1）').props.onClick(); await u.flush()
assert.ok(u.requests.at(-1).includes('reveal=1')); assert.equal(u.nodes().find((n) => n.type === 'textarea' && n.props.id === 'compose-file-content').props.value, 'SECRET=real')
u.nodes().find((n) => n.type === 'textarea' && n.props.id === 'compose-file-content').props.onChange({ target: { value: 'SECRET=changed' } }); u.render()
u.putError = new apiModule.ApiError(409, 'fixture CAS conflict')
editor = u.nodes().find((n) => n.type === Modal && n.props.open && n.props.title.includes('.env')); editorButton('保存（仅配置，未部署）').props.onClick(); await u.flush()
assert.deepEqual(u.posts.at(-1), { path: '/api/compose/projects/directory-a/file', body: { name: '.env', content: 'SECRET=changed', baseHash: 'hash-one' } })
assert.equal(u.nodes().find((n) => n.type === 'textarea' && n.props.id === 'compose-file-content').props.value, 'SECRET=changed')
assert.ok(u.nodes().some((n) => n.props.className === 'callout callout-danger'))
assert.equal(u.posts.filter((p) => p.path.endsWith('/op')).length, opPosts, 'Saving configuration never deploys')
editor = u.nodes().find((n) => n.type === Modal && n.props.open && n.props.title.includes('.env')); editorButton('关闭').props.onClick(); u.render()
dialog = u.nodes().find((n) => n.type === ConfirmDialog)
assert.match(dialog.props.spec.title, /未保存/); assert.equal(dialog.props.spec.deletesData, false); assert.match(dialog.props.spec.impact, /磁盘上的配置保持原样/)
dialog.props.onConfirm(); u.render()
assert.equal(u.nodes().find((n) => n.type === Modal && n.props.open), undefined, 'Confirming the discard closes the editor')
assert.equal(u.posts.filter((p) => p.path.endsWith('/op')).length, opPosts)
u.cleanup(); assert.equal(u.timers.size, 0)
const late = harness().h; late.render(); let resolveReceipt
late.receipt = new Promise((resolve) => { resolveReceipt = resolve }); late.op(late.projects[0], '启动'); late.cleanup(); resolveReceipt({ run_id: 99 }); await settle(); assert.equal(late.lateWrites, 0, 'Unmount drops a late operation receipt')

const css = readFileSync(new URL('pages/compose-cards.css', import.meta.url), 'utf8')
const sheet = require('postcss').parse(css)
assert.doesNotMatch(css, /gradient\(/, 'compose-cards.css keeps flat surfaces')
const tokens = new Map()
const inRoot = (decl) => decl.parent?.type === 'rule' && Array.isArray(decl.parent.selectors) && decl.parent.selectors.every((selector) => selector.trim() === ':root')
sheet.walkDecls((decl) => { if (inRoot(decl) && decl.prop.startsWith('--')) tokens.set(decl.prop, decl.value.trim()) })
const pixels = (value, depth = 0) => {
  const raw = value.trim(), token = /^var\(\s*(--[\w-]+)\s*\)$/.exec(raw)
  if (token) { assert.ok(depth < 4 && tokens.has(token[1]), `font-size token ${token[1]} must be declared in :root`); return pixels(tokens.get(token[1]), depth + 1) }
  const unit = /^(-?\d*\.?\d+)(px|rem|em)$/.exec(raw)
  assert.ok(unit, `font-size must be a literal px/rem/em value or a :root token, got ${raw}`)
  return unit[2] === 'px' ? Number(unit[1]) : Number(unit[1]) * 16
}
sheet.walkDecls((decl) => {
  if (!inRoot(decl)) assert.doesNotMatch(decl.value, /#[0-9a-fA-F]{3,8}(?![0-9a-fA-F])/, `Hard-coded colour outside :root: ${decl.prop} ${decl.value}`)
  if (decl.prop === 'font-size') assert.ok(pixels(decl.value) >= 13, `font-size below 13px: ${decl.value}`)
})
console.log('PASS: exact container association/project-card tree/per-container resources; max4 atomic settled+3s/StrictMode/replacement/unmount; null/unavailable/own-stale snapshots; bare project heading/independent update tags; single action group/self protection/pending guard; page-level run slot; expand-driven project logs/late responses; .env reveal/CAS/unsaved-edit confirm; memory-only fixture APIs; compose-cards.css quality')
