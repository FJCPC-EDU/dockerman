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
const apiModule = load('api.ts', { './dashboard-cache': { clearDashboardCache() {} } })
const lib = load('lib.ts', { './api': apiModule })
const portLinks = load('pages/port-links.ts', { '../api': apiModule })
const Dummy = () => null, DataTable = () => null
const makeRow = (id, state = 'running', protectedContainer = false) => ({ id, short_id: id, name: `fixture-${id}`, image: 'fixture/image:latest', image_id: '', state, status: state, health: '', created: 1, project: '', service: '', ports: [], protected: protectedContainer })
const rows = [makeRow('self', 'running', true), makeRow('normal'), makeRow('stopped', 'exited')]
const list = { data: { connected: true, error: '', containers: rows }, error: null, loading: false, reload() {} }
const slots = [], posts = [], requests = []
let cursor = 0, effects = [], tree
const hooks = {
  useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: initial }; return [slots[i].value, (next) => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next }] },
  useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { current: initial }; return slots[i] },
  useEffect(effect, deps) { const i = cursor++, previous = slots[i]; if (!previous || deps.some((v, j) => !Object.is(v, previous.deps[j]))) effects.push(() => { previous?.cleanup?.(); slots[i] = { deps, cleanup: effect() } }) },
}
const module = load('pages/Containers.tsx', {
  react: hooks,
  'react-router-dom': { Link: ({ to, children }) => React.createElement('a', { href: to }, children), useSearchParams: () => [new URLSearchParams()] },
  '../api': { ...apiModule, api: { get(path) { requests.push(path); return Promise.resolve({}) }, post(path, body) { posts.push({ path, body }); return Promise.resolve({ ok: true }) } } },
  '../lib': { ...lib, useLoad: () => list, notify() {} },
  '../components/DataTable': { default: DataTable }, '../components/StatusTag': { default: Dummy },
  '../components/Copyable': { default: ({ value }) => React.createElement('span', null, value) },
  '../components/CopyText': { default: ({ value, display }) => React.createElement('span', null, display ?? value) },
  '../components/Drawer': { default: Dummy, DetailRow: Dummy, DetailSection: Dummy },
  '../components/ConfirmDialog': { default: Dummy }, '../components/StateBlock': { default: Dummy, classifyError: () => 'error' }, './containers.css': {},
  './port-links': portLinks,
})
const port = (host_port, container_port, host_ip = '0.0.0.0', protocol = 'tcp') => ({ host_port, container_port, host_ip, protocol })
assert.deepEqual(module.containerPortMappings(), [])
assert.deepEqual(module.containerPortMappings([port(10001, 1000), port(10001, 1000, '::'), port(53, 53, '', 'udp'), port(0, 80)]), ['10001:1000', '53:53/udp', '80/tcp（未发布）'])
assert.deepEqual(module.containerPortMappings([port(20, 80), port(100, 80), port(65535, 65535), port(0, 443, '', ''), port(2, 0), port(2, 65536), port(-1, 80), port(NaN, 80), port(65536, 80)]), ['20:80', '100:80', '65535:65535', '443/未知协议（未发布）'])
function render() { cursor = 0; effects = []; tree = module.default(); for (const effect of effects) effect() }
const children = (node) => React.Children.toArray(node?.props?.children)
const tables = () => children(tree).flatMap(children).filter((node) => node.type === DataTable)
const buttons = (node) => children(node).flatMap((child) => child.type === 'button' ? [child] : buttons(child))
render()
assert.equal(tables().length, 1, 'Container page contains only the container inventory')
assert.equal(requests.length, 0, 'No default stats requests originate from the container page')
const actions = (row) => tables()[0].props.columns.find((c) => c.key === 'actions').render(row)
assert.deepEqual(buttons(actions(rows[0])).map((b) => b.props.children), ['日志'])
assert.deepEqual(buttons(actions(rows[1])).map((b) => b.props.children), ['日志', '停止', '重启', '删除'])
assert.deepEqual(buttons(actions(rows[2])).map((b) => b.props.children), ['日志', '启动', '重启', '删除'])
const mapping = tables()[0].props.columns.find((c) => c.key === 'ports')
assert.match(renderToStaticMarkup(mapping.render({ ...rows[1], ports: [port(10001, 1000)] })), /10001:1000/)
assert.doesNotMatch(renderToStaticMarkup(mapping.render({ ...rows[1], ports: [port(10001, 1000)] })), /条映射/)
buttons(actions(rows[1])).find((b) => b.props.children === '删除').props.onClick()
render()
const confirmation = children(tree).find((node) => node.props?.spec)?.props
assert.ok(confirmation.spec.deletesData && confirmation.spec.title.includes('强制删除'))
assert.equal(posts.length, 0, 'Deletion requires confirmation before a mutation')
confirmation.onCancel(); render()
for (const slot of slots) slot?.cleanup?.()
const source = readFileSync(new URL('pages/Containers.tsx', import.meta.url), 'utf8')
assert.doesNotMatch(source, /ContainerStatsResp|statsRound|\/stats|实时资源统计/)
assert.match(source, /DockerMan 自身/)
require('postcss').parse(readFileSync(new URL('pages/containers.css', import.meta.url), 'utf8'))
console.log('PASS: direct validated port mappings, IPv4/IPv6 duplicate collapse, UDP/exposed ports, actual range/unknown handling, inventory-only container page, no default stats requests, action/protection/deletion confirmation, DockerMan display; no network mutations')
