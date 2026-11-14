import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

// Exercise the actual pure exports; no React mount, requests, or shared-file edits.
function pureExports(relative) {
  const path = fileURLToPath(new URL(relative, import.meta.url))
  const parsed = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX)
  const end = parsed.statements.findIndex((s) => s.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword))
  assert.ok(end >= 0, `${relative}: missing default component boundary`)
  const prefix = parsed.statements.slice(0, end).filter((s) => !ts.isImportDeclaration(s)).map((s) => s.getText(parsed)).join('\n')
  const { outputText } = ts.transpileModule(prefix, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } })
  const exports = {}
  runInNewContext(outputText, { exports, URL }, { filename: path, timeout: 1000 })
  return exports
}
const registry = pureExports('./components/RegistrySettingsDialog.tsx')
const compose = pureExports('./pages/Compose.tsx')
const emptyConfig = { docker_hub_mirrors: [], ghcr_mirrors: [], proxy_url: '', no_proxy: '', use_mirrors: false }
const settings = {
  config: { ...emptyConfig, docker_hub_mirrors: ['https://selected.test'], ghcr_mirrors: ['https://hub.test'] },
  catalog: { docker_hub: [{ name: 'Hub preset', url: 'https://HUB.test/' }, { name: 'Duplicate', url: 'https://hub.test' }], ghcr: [{ name: 'GHCR preset', url: 'https://ghcr.test/ns/' }] },
  daemon: { registry_mirrors: ['https://daemon.test/', 'https://selected.test/'], http_proxy: '', https_proxy: '', no_proxy: '' },
  scope: 'application',
}
const added = { docker_hub_mirrors: ['https://custom.test/', 'https://hub.test/'], ghcr_mirrors: ['https://custom-ghcr.test'] }
assert.equal(registry.isRegistrySettings(settings), true)
for (const bad of [null, {}, { ...settings, config: null }, { ...settings, catalog: { docker_hub: [], ghcr: [{ name: 'bad', url: 1 }] } }]) assert.equal(registry.isRegistrySettings(bad), false)
assert.equal(registry.registryUrlError('https://mirror.test/namespace'), '')
assert.equal(registry.registryUrlError('http://127.0.0.1:7890/', true), '')
for (const bad of ['', 'ftp://mirror.test', 'https:mirror.test', 'https://mirror.test\\\\path', 'https://user:pass@mirror.test', 'https://mirror.test?q=x', 'https://mirror.test?', 'https://mirror.test#', 'https://mirror.test/%2f', 'https://mirror.test\n', ' https://mirror.test', 'https://mirror.test:65536']) assert.ok(registry.registryUrlError(bad), bad)
assert.ok(registry.registryUrlError('https://proxy.test/path', true))
assert.equal(registry.registryDraftError(emptyConfig), '')
assert.equal(registry.registryDraftError({ ...emptyConfig, proxy_url: 'http://proxy.test:7890', no_proxy: 'localhost,127.0.0.1,10.0.0.0/8' }), '')
for (const bad of [
  { proxy_url: 'http://proxy.test/path' }, { proxy_url: 'http://u:p@proxy.test' }, { no_proxy: 'localhost\nother' }, { no_proxy: 'a'.repeat(4097) },
  { no_proxy: Array(257).fill('localhost').join(',') }, { docker_hub_mirrors: Array(17).fill('https://mirror.test') }, { ghcr_mirrors: ['http://bad.test?query'] },
]) assert.ok(registry.registryDraftError({ ...emptyConfig, ...bad }))
const before = JSON.stringify({ settings, added })
const targets = registry.registryProbeTargets(settings, settings.config, added)
assert.equal(targets.length, 7)
assert.equal(targets.filter((t) => t.url === 'https://hub.test').length, 2, 'same URL in different registry types stays independent')
for (const [registryName, url] of [['docker_hub', 'https://hub.test'], ['docker_hub', 'https://selected.test'], ['docker_hub', 'https://custom.test'], ['docker_hub', 'https://daemon.test'], ['ghcr', 'https://ghcr.test/ns'], ['ghcr', 'https://hub.test'], ['ghcr', 'https://custom-ghcr.test']]) assert.ok(targets.some((t) => t.registry === registryName && t.url === url), `${registryName} ${url}`)
assert.equal(JSON.stringify({ settings, added }), before, 'collecting targets preserves draft and settings')
const boundary = { ...settings, catalog: { docker_hub: Array.from({ length: 64 }, (_, i) => ({ name: String(i), url: `https://source-${i}.test` })), ghcr: [] }, daemon: { ...settings.daemon, registry_mirrors: [] } }
const noAdded = { docker_hub_mirrors: [], ghcr_mirrors: [] }
assert.equal(registry.registryProbeTargets(boundary, emptyConfig, noAdded).length, 64)
assert.throws(() => registry.registryProbeTargets(boundary, emptyConfig, { ...noAdded, ghcr_mirrors: ['https://overflow.test'] }), /64/)
assert.equal(registry.registryProbeTargets({ ...boundary, catalog: { docker_hub: Array(100).fill({ name: 'duplicate', url: 'https://one.test' }), ghcr: [] } }, emptyConfig, noAdded).length, 1)
assert.throws(() => registry.registryProbeTargets({ ...settings, daemon: { ...settings.daemon, registry_mirrors: ['file:///tmp/fixture'] } }, emptyConfig, noAdded), /URL/)
const results = targets.map((t) => ({ ...t, status: 'available', available: true, duration_ms: 12.5, detail: 'fixture probe' }))
assert.equal(registry.isRegistryProbeResponse({ results }, targets), true)
assert.equal(registry.isRegistryProbeResponse({ results: [...results].reverse() }, targets), true)
for (const status of ['available', 'unavailable', 'auth_required', 'unknown']) {
  assert.equal(registry.isRegistryProbeResponse({ results: results.map((r) => ({ ...r, status, available: status === 'available' })) }, targets), true, status)
}
for (const bad of [
  { registry: 'other' }, { registry: new String('docker_hub') }, { url: 'https://unrequested.test' }, { url: '' },
  { status: 'success' }, { status: new String('available') }, { status: 'unknown', available: true }, { available: false }, { available: 1 },
  { duration_ms: -1 }, { duration_ms: NaN }, { duration_ms: Infinity }, { duration_ms: '12' }, { detail: null },
]) assert.equal(registry.isRegistryProbeResponse({ results: [{ ...results[0], ...bad }, ...results.slice(1)] }, targets), false)
for (const bad of [null, {}, { results: [] }, { results: Array(targets.length) }, { results: results.slice(1) }, { results: [...results, results[0]] }, { results: [results[0], results[0], ...results.slice(2)] }]) assert.equal(registry.isRegistryProbeResponse(bad, targets), false)
assert.equal(registry.isRegistryProbeResponse({ results: [] }, []), false)
assert.equal(registry.isRegistryProbeResponse({ results }, [...targets, targets[0]]), false)
const alias = { ...results[0], url: `${results[0].url}/` }
assert.equal(registry.isRegistryProbeResponse({ results: [alias, ...results.slice(1)] }, targets), true)

const context = { id: 42, dir: 'apps/fixture', op: 'update' }
const run = { id: 42, target: 'apps/fixture', kind: 'compose_update', status: 'success' }
for (const status of ['success', 'failure', 'canceled', 'interrupted']) assert.equal(compose.isComposeRunTerminal({ ...run, status }, context), true, status)
for (const bad of [{ id: 41 }, { id: 43 }, { target: 'apps/other' }, { kind: 'compose_pull' }, { status: 'running' }, { status: 'unknown' }]) assert.equal(compose.isComposeRunTerminal({ ...run, ...bad }, context), false)
assert.equal(compose.isComposeRunTerminal(run, null), false, 'old completion after cleared run is ignored')
assert.equal(compose.hasComposeUpdate({ update_available: true }), true)
assert.equal(compose.hasComposeUpdate({ update_available: false, images: [{ status: 'update' }] }), true)
assert.equal(compose.hasComposeUpdate({ update_available: null, images: [{ status: 'unknown' }] }), false)
assert.equal(compose.isSelfProject({ dir: 'apps/fixture', files: { project: 'fixture' } }, [{ project: 'fixture', protected: true }]), true)
assert.equal(compose.isSelfProject({ dir: 'apps/fixture', files: { project: 'fixture' } }, [{ project: 'other', protected: true }]), false)
assert.equal(compose.isSelfProject({ dir: 'apps/fixture' }, [{ project: 'apps/fixture', id: 'self', protected: false }], 'self'), true)
console.log('registry-probe.selfcheck: draft validation, source dedup/64 limit, strict receipts, Compose terminal identity and protection passed')
