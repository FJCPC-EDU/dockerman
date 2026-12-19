import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8')
function load(relative, dependencies = {}) {
  const code = ts.transpileModule(source(relative), { fileName: relative, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((name) => dependencies[name] ?? require(name), module, module.exports)
  return module.exports
}
const api = load('api.ts', { './dashboard-cache': { clearDashboardCache() {} } })
const portLinks = load('pages/port-links.ts', { '../api': api })
const DataTable = () => null, Copyable = () => null, Link = () => null
let list = { data: null, loading: true, error: null, reload() {} }
const ports = load('pages/Ports.tsx', {
  'react-router-dom': { Link }, '../api': api, '../lib': { useLoad: () => list },
  '../components/DataTable': { default: DataTable }, '../components/Copyable': { default: Copyable },
  '../components/StatusTag': { default: () => null }, './port-links': portLinks,
})
const { visiblePortRows, validPort, hostPort, portMapping } = ports
const row = Object.freeze({ container_id: 'real/id', container_name: 'dockerman', project: 'project/app', service: 'web', state: 'running', host_ip: '0.0.0.0', host_port: 20, container_port: 8080, protocol: 'tcp', kind: 'published', conflict: true, conflict_with: 'other-container' })
const keep = [row, { ...row, host_ip: '192.0.2.10', host_port: 100 }, { ...row, host_ip: '', host_port: 0, container_port: 443, kind: 'exposed', conflict: false }, { ...row, host_ip: '127.0.0.1', host_port: 0, container_port: 3000, kind: 'config', state: 'exited' }]
const ipv6 = ['::', '[::]', '::1', '[::1]', '2001:db8::1', '::ffff:192.0.2.10', '[::ffff:192.0.2.10]'].map((host_ip) => ({ ...row, host_ip }))
const input = Object.freeze([...keep, ...ipv6])
assert.deepEqual(visiblePortRows(input), keep)
for (const [i, value] of visiblePortRows(input).entries()) assert.equal(value, keep[i], 'filter preserves real identifiers, state, conflict and port data')
assert.deepEqual(visiblePortRows([]), [])
assert.deepEqual(visiblePortRows(ipv6), [])
for (const port of [1, 20, 100, 65535]) assert.equal(validPort(port), port)
for (const port of [null, undefined, '', '8080', 0, -1, 65536, 1.5, NaN, Infinity]) assert.equal(validPort(port), null)
assert.equal(hostPort(row), '0.0.0.0:20')
assert.equal(hostPort({ ...row, host_ip: '' }), '—:20', 'do not invent an IP for an empty host')
assert.equal(portMapping(row), '0.0.0.0:20 -> 8080/tcp')
assert.equal(portMapping(keep[2]), '— -> 443/tcp')
assert.equal(portMapping(keep[3]), '— -> 3000/tcp')
assert.equal(portMapping({ ...row, host_port: 65535, container_port: 1 }), '0.0.0.0:65535 -> 1/tcp')
for (const port of [null, undefined, '80', 0, -1, 65536, 1.5, NaN, Infinity]) assert.equal(portMapping({ ...row, host_port: port, container_port: port, protocol: '' }), '— -> —/—', 'unknown ports do not become fake mappings')

function find(node, test) {
  if (Array.isArray(node)) return node.map((child) => find(child, test)).find(Boolean)
  if (!node || typeof node !== 'object') return undefined
  return test(node) ? node : find(node.props?.children, test)
}
const tableProps = () => find(ports.default(), (node) => node.type === DataTable).props
assert.equal(tableProps().rows, null, 'initial load keeps loading state')
list = { ...list, loading: false, data: { connected: true, error: '', port_rows: input, note: 'known Docker view' } }
const props = tableProps(), column = (key) => props.columns.find((c) => c.key === key)
assert.deepEqual(props.rows, keep, 'search, counts and paging all receive IPv6-filtered rows')
assert.equal(props.layout, undefined, 'the shared default layout is used')
assert.equal(props.columns[0].key, 'container', 'card title is the real container')
assert.equal(column('container').sortValue(row), 'dockerman', 'real container name stays lowercase')
assert.deepEqual([...keep.slice(0, 2)].reverse().sort((a, b) => column('host').sortValue(a) - column('host').sortValue(b)).map((r) => r.host_port), [20, 100])
assert.equal(typeof column('host').sortValue(row), 'number')
assert.ok(Number.isNaN(column('host').sortValue(keep[2])))
assert.ok(Number.isNaN(column('container_port').sortValue({ ...row, container_port: 0 })))
assert.equal(find(column('actions').render(row), (node) => node.type === Copyable).props.value, portMapping(row))
assert.equal(find(column('container').render(row), (node) => node.type === Link).props.to, '/containers?id=real%2Fid')
assert.equal(find(column('project').render(row), (node) => node.type === Link).props.to, '/compose?project=project%2Fapp')
assert.ok(props.filters.find((f) => f.key === 'state').apply(keep[3], 'stopped'))
assert.ok(props.filters.find((f) => f.key === 'kind').apply(keep[3], 'config'))
assert.ok(props.filters.find((f) => f.key === 'conflict').apply(row, 'yes'))
list = { ...list, data: { ...list.data, connected: false, error: 'known disconnect' } }
assert.deepEqual(tableProps().rows, keep, 'disconnected refresh retains known data')
assert.equal(tableProps().error.status, 503)

const command = 'docker exec dockerman cat /data/bootstrap-token'
for (const relative of ['App.tsx', 'components/AccountPanel.tsx', 'pages/Login.tsx', 'pages/NotFound.tsx', 'components/StateBlock.tsx']) {
  const text = source(relative)
  assert.match(text, /DockerMan/, `${relative}: visible brand`)
  assert.doesNotMatch(text.replaceAll('/dockerman-icon.png', '').replaceAll(command, ''), /\b(?:dockerman|Dockerman)\b/, `${relative}: old visible branding`)
}
const app = source('App.tsx'), login = source('pages/Login.tsx'), account = source('components/AccountPanel.tsx')
assert.doesNotMatch(app, /className="(?:nav|brand)-caption"/)
assert.match(app, /const NAV:/)
assert.match(app, /<Navigation \/>/)
assert.match(app, /<Navigation onNavigate=/)
assert.match(app, /className="skip-link" href="#main">跳转到工作区/)
assert.equal((app.match(/src="\/dockerman-icon\.png"/g) ?? []).length, 4)
assert.match(login, /src="\/dockerman-icon\.png"/)
assert.ok(login.includes(command))
const accountConfig = load('components/account.ts')
assert.equal(accountConfig.DEFAULT_UPDATE_IMAGE, 'ghcr.io/fjcpc-edu/dockerman:latest')
assert.equal(accountConfig.defaultUpdateImage({ version: '1', default_update_image: 'ghcr.io/fjcpc-edu/dockerman:stable' }), 'ghcr.io/fjcpc-edu/dockerman:stable')
assert.match(account, /const target = defaultUpdateImage\(system\)/)
assert.match(app, /image: defaultUpdateImage\(system\)/)
assert.doesNotMatch(account, /void checkForUpdate\(DEFAULT_UPDATE_IMAGE/)
assert.match(account, /system\?\.self_update\?\.container_name \|\| '尚未获取'/)
assert.match(account, /useState\(DEFAULT_UPDATE_IMAGE\)/)
assert.match(account, /api\.post<UpdateReceipt>\('\/api\/system\/update', body\)/)
const html = source('../index.html'), svg = source('../public/dockerman-icon.svg')
assert.match(html, /<title>DockerMan · Docker 工作区<\/title>/)
assert.match(html, /name="description" content="DockerMan —/)
assert.match(html, /localStorage\.getItem\('dockerman\.appearance'\)/)
assert.match(html, /href="\/favicon\.png"/)
assert.match(html, /src="\/src\/main\.tsx"/)
assert.match(svg, /<title id="brand-title">DockerMan<\/title>/)
assert.match(svg, /<desc id="brand-description">DockerMan 图标：/)
assert.equal(createHash('sha256').update(svg.replace(/\r\n/g, '\n').replace(/<title\b[^>]*>[\s\S]*?<\/title>|<desc\b[^>]*>[\s\S]*?<\/desc>/g, '')).digest('hex'), '32d31111caae99e718e062841152dba53fdc79dfcaabbd28b017c68c6dbf76fe', 'SVG geometry is untouched')
console.log('BRAND_PORTS_SELFCHECK_PASS: IPv6 filtered before table rows; real/unknown ports; numeric sorting; copy and route mappings; stopped/conflict/loading retention; DockerMan branding; real identifiers, image/asset/storage URLs, navigation/skiplink and SVG geometry preserved')
