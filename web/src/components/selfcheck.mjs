import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
function load(name) {
  const code = ts.transpileModule(readFileSync(new URL(name, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', code)(module, module.exports)
  return module.exports
}
const { MIN_PASSWORD_LENGTH, DEFAULT_UPDATE_IMAGE, UPDATE_CHECK_WINDOW, defaultUpdateImage, isSystemInfo, isSelfUpdateCheck, canApplySelfUpdate, updateOutcome, readMonitor } = load('account.ts')
const { copyText } = load('clipboard.ts')
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
require('postcss').parse(css)
assert.doesNotMatch(css, /gradient\(/)
assert.equal(MIN_PASSWORD_LENGTH, 6)
assert.equal(DEFAULT_UPDATE_IMAGE, 'ghcr.io/fjcpc-edu/dockerman:latest')
assert.equal(UPDATE_CHECK_WINDOW, 180_000)
assert.equal(defaultUpdateImage(null), DEFAULT_UPDATE_IMAGE)
assert.equal(defaultUpdateImage({ version: '0.8.29', default_update_image: 'registry.example/team/dockerman:stable' }), 'registry.example/team/dockerman:stable')
assert.equal(defaultUpdateImage({ version: '0.8.29', default_update_image: '  ' }), DEFAULT_UPDATE_IMAGE)
const before = { version: '1.0', commit: 'abc', self_update: { available: true, current_image: 'dockerman:1' } }
assert.ok(isSystemInfo(before))
assert.ok(isSystemInfo({ version: 'dev' }))
for (const value of [null, '', {}, { version: '' }, { version: '1', commit: 2 }, { version: '1', self_update: null }, { version: '1', self_update: { available: true, current_image: {} } }]) assert.equal(isSystemInfo(value), false)
const state = { healthy: true, before, current: before, runStatus: 'running', sawDisconnect: false }
assert.equal(updateOutcome(state), 'waiting')
assert.equal(updateOutcome({ ...state, healthy: false, sawDisconnect: true, runStatus: 'success' }), 'waiting')
assert.equal(updateOutcome({ ...state, current: null, runStatus: 'success' }), 'waiting')
assert.equal(updateOutcome({ ...state, runStatus: 'success' }), 'waiting')
assert.equal(updateOutcome({ ...state, runStatus: 'success', sawDisconnect: true }), 'waiting')
for (const status of ['failure', 'canceled', 'interrupted']) assert.equal(updateOutcome({ ...state, runStatus: status }), 'failed')
for (const current of [{ ...before, version: '1.1' }, { ...before, commit: 'def' }]) assert.equal(updateOutcome({ ...state, current }), 'verified')
const identified = { ...before, self_update: { ...before.self_update, current_image_id: 'sha256:old', container_id: 'old-container' } }
const replaced = { ...identified, self_update: { ...identified.self_update, container_id: 'new-container' } }
assert.equal(updateOutcome({ ...state, before: identified, current: replaced, runStatus: 'interrupted' }), 'verified')
assert.equal(updateOutcome({ ...state, before: identified, current: { ...replaced, self_update: { ...replaced.self_update, available: false } }, runStatus: 'interrupted' }), 'waiting')
assert.equal(updateOutcome({ ...state, current: { ...before, self_update: { ...before.self_update, current_image: 'dockerman:2' } } }), 'waiting')
assert.equal(updateOutcome({ ...state, current: replaced, healthy: false }), 'waiting')
assert.equal(isSystemInfo({ ...before, self_update: { ...before.self_update, current_image_id: 7 } }), false)
const oldImage = 'sha256:' + 'b'.repeat(64), newImage = 'sha256:' + 'c'.repeat(64), containerID = 'a'.repeat(64)
const check = { image: DEFAULT_UPDATE_IMAGE, container_id: containerID, current_image_id: oldImage, remote_image_id: newImage, update_available: true, checked_at: 1 }
const currentSystem = { version: '0.4.0', self_update: { available: true, current_image_id: oldImage, container_id: containerID } }
assert.equal(isSelfUpdateCheck(check), true)
assert.equal(isSelfUpdateCheck({ ...check, remote_image_id: oldImage, update_available: false }), true)
for (const bad of [null, {}, { ...check, update_available: null }, { ...check, update_available: false }, { ...check, container_id: 'short' }, { ...check, current_image_id: oldImage.toUpperCase() }, { ...check, remote_image_id: '' }, { ...check, checked_at: NaN }, { ...check, checked_at: 0 }]) assert.equal(isSelfUpdateCheck(bad), false)
assert.equal(canApplySelfUpdate(check, currentSystem), true)
for (const system of [null, { ...currentSystem, self_update: { ...currentSystem.self_update, available: false } }, { ...currentSystem, self_update: { ...currentSystem.self_update, container_id: 'd'.repeat(64) } }, { ...currentSystem, self_update: { ...currentSystem.self_update, current_image_id: newImage } }]) assert.equal(canApplySelfUpdate(check, system), false)
assert.equal(canApplySelfUpdate({ ...check, update_available: false }, currentSystem), false)
const wrongReplacement = { version: '0.5.0', self_update: { ...currentSystem.self_update, container_id: 'd'.repeat(64) } }
assert.equal(updateOutcome({ healthy: true, before: currentSystem, current: wrongReplacement, runStatus: 'success', expectedImageID: newImage }), 'waiting')
assert.equal(updateOutcome({ healthy: true, before: currentSystem, current: wrongReplacement, runStatus: 'interrupted', expectedImageID: newImage }), 'failed')
const checkedReplacement = { ...wrongReplacement, self_update: { ...wrongReplacement.self_update, current_image_id: newImage } }
assert.equal(updateOutcome({ healthy: true, before: currentSystem, current: checkedReplacement, runStatus: 'interrupted', expectedImageID: newImage }), 'verified')
assert.equal(updateOutcome({ healthy: true, before: currentSystem, current: { ...checkedReplacement, self_update: { ...checkedReplacement.self_update, available: false } }, expectedImageID: newImage }), 'waiting')

const tableCode = require('esbuild').buildSync({ entryPoints: [fileURLToPath(new URL('DataTable.tsx', import.meta.url))], bundle: true, platform: 'node', format: 'cjs', write: false, loader: { '.css': 'empty' }, external: ['react', 'react/jsx-runtime'] }).outputFiles[0].text
const tableModule = { exports: {} }
new Function('require', 'module', 'exports', tableCode)(require, tableModule, tableModule.exports)
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const props = { columns: [{ key: 'name', title: '名称', render: (row) => row.name, sortValue: (row) => row.name }], rows: [{ id: 'test-record', name: 'known record' }], rowKey: (row) => row.id, defaultSort: { key: 'name', dir: 'asc' }, onRowClick: () => {} }
const renderTable = (extra) => renderToStaticMarkup(React.createElement(tableModule.exports.default, { ...props, ...extra }))
assert.match(renderTable({}), /<table class="data-table">[\s\S]*?data-row-key="test-record"[\s\S]*?class="row-clickable"/, 'Table is the default layout')
assert.match(renderTable({}), /共 1 条 · 名称 升序/)
assert.match(renderTable({}), /aria-sort="ascending"/)
assert.match(renderTable({}), /tabindex="0"/)
assert.match(renderTable({ layout: 'cards' }), /article[^>]*data-row-key="test-record"[^>]*class="data-card row-clickable"/, 'Cards stay available as an explicit layout')
assert.match(renderTable({ loading: true }), /known record/)
assert.match(renderTable({ loading: true }), /正在刷新/)
assert.match(renderTable({ error: { message: 'refresh error' } }), /保留上次成功的数据/)
assert.match(renderTable({ error: { message: 'refresh error' } }), /known record/)
assert.match(renderTable({ rows: null, loading: true }), /state-loading/)

const descriptors = Object.fromEntries(['navigator', 'document', 'HTMLElement', 'fetch'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
function global(name, value) { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
try {
  let copied = ''
  global('navigator', { clipboard: { writeText: async (value) => { copied = value } } })
  global('document', { createElement: () => { throw new Error('Secure clipboard should not create a fallback control') } })
  await copyText('secure value'); assert.equal(copied, 'secure value')

  let removed = false, focused = 0, appended = '', selected = false
  const savedRange = { id: 'original selection' }
  const restored = []
  class Element {
    style = {}
    closest() { return dialog }
    focus() { focused++ }
    select() { selected = true }
    setSelectionRange(start, end) { assert.equal(start, 0); assert.equal(end, this.value.length) }
    remove() { removed = true }
  }
  const dialog = { appendChild: (el) => { appended = 'dialog'; copied = el.value } }
  const input = new Element(), active = new Element()
  const selection = { rangeCount: 1, getRangeAt: () => ({ cloneRange: () => savedRange }), removeAllRanges: () => { restored.length = 0 }, addRange: (range) => restored.push(range) }
  const document = { activeElement: active, getSelection: () => selection, createElement: () => { removed = false; return input }, querySelectorAll: () => ({ length: 1, item: () => dialog }), body: { appendChild: (el) => { appended = 'body'; copied = el.value } }, execCommand: (command) => { assert.equal(command, 'copy'); return true } }
  global('HTMLElement', Element); global('document', document); global('navigator', {})
  await copyText('HTTP 完整值\n第二行')
  assert.equal(copied, 'HTTP 完整值\n第二行'); assert.equal(appended, 'dialog')
  assert.ok(selected && removed); assert.equal(focused, 2); assert.deepEqual(restored, [savedRange])

  navigator.clipboard = { writeText: async () => { throw new Error('Not allowed') } }
  await copyText('fallback after denial'); assert.equal(copied, 'fallback after denial')
  active.closest = () => null
  await copyText('top dialog fallback'); assert.equal(appended, 'dialog')
  document.querySelectorAll = () => ({ length: 0, item: () => null })
  await copyText('body fallback'); assert.equal(appended, 'body')
  document.execCommand = () => false
  await assert.rejects(copyText('manual copy'), /浏览器未完成复制/)
  assert.ok(removed); assert.deepEqual(restored, [savedRange])

  const controller = new AbortController()
  global('fetch', async (path, options) => { assert.equal(path, '/api/system'); assert.equal(options.cache, 'no-store'); assert.equal(options.credentials, 'same-origin'); assert.equal(options.signal, controller.signal); return { ok: true, json: async () => before } })
  assert.deepEqual(await readMonitor('/api/system', controller.signal), before)
  global('fetch', async () => ({ ok: false, status: 503 }))
  await assert.rejects(readMonitor('/api/health', controller.signal), /HTTP 503/)
} finally {
  for (const [name, descriptor] of Object.entries(descriptors)) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name] }
}
console.log('PASS: stylesheet parse, no gradients, update verification, response guards, six-character minimum, HTTP/dialog clipboard fallback, cleanup, polling request semantics, table accessibility and stale-data refresh retention')
