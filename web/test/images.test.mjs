import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/pages/Images.tsx', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText
const image = { id: 'sha256:' + 'a'.repeat(64), repo_tags: ['ghcr.io/test/app:latest', 'mirror.test/test/app:latest'], used: true, containers: 1 }

function harness(deleteResult = { deleted: [{ untagged: image.repo_tags[1] }] }, deleteError = null) {
  const states = [], reloads = [], requests = []
  let stateIndex = 0, loadIndex = 0
  const jsx = (type, props) => ({ type, props: props ?? {} })
  const module = { exports: {} }
  const require = (name) => {
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx }
    if (name === 'react') return { useMemo: (create) => create(), useState(initial) {
      const i = stateIndex++
      if (!(i in states)) states[i] = initial
      return [states[i], (value) => { states[i] = value }]
    } }
    if (name === '../api') return { api: { del: async (url) => { requests.push(url); if (deleteError) throw deleteError; return deleteResult } }, seg: encodeURIComponent, ApiError: Error }
    if (name === '../lib') return {
      useLoad() {
        const i = loadIndex++
        return { data: i === 0 ? { connected: true, images: [image] } : { settings: { enabled: true, interval_minutes: 60 }, results: [] }, reload: () => reloads.push(i) }
      }, useInterval() {}, notify() {}, fmtBytes: String, fmtTime: () => '',
    }
    return { default: name }
  }
  new Function('require', 'module', 'exports', compiled)(require, module, module.exports)
  const render = () => { stateIndex = 0; loadIndex = 0; return module.exports.default() }
  return { render, reloads, requests, exports: module.exports }
}

function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes)
  if (!node || typeof node !== 'object') return []
  return [node, ...nodes(node.props?.children)]
}
const byType = (tree, type) => nodes(tree).find((n) => n.type === type)
const flush = () => new Promise((resolve) => setImmediate(resolve))

test('manual refresh and every pull terminal status refresh both snapshots', () => {
  for (const status of ['success', 'failure', 'interrupted']) {
    const h = harness(), tree = h.render()
    nodes(tree).find((n) => n.type === 'button' && n.props.children === '刷新').props.onClick()
    assert.deepEqual(h.reloads.splice(0), [0, 1])
    nodes(tree).find((n) => n.type === '../components/LogPanel' && n.props.title === '拉取日志').props.onDone({ status })
    assert.deepEqual(h.reloads, [0, 1])
  }
})

test('tag removal guards ImageID and refreshes both snapshots even on partial deletion', async () => {
  for (const error of ['', 'one deletion failed']) {
    const h = harness({ deleted: [{ untagged: image.repo_tags[1] }], error })
    const table = byType(h.render(), '../components/DataTable')
    const repo = table.props.columns.find((c) => c.key === 'repo').render(image)
    const buttons = nodes(repo).filter((n) => n.type === 'button')
    assert.equal(buttons.length, 2, 'each source in a multi-tag row has its own removal action')
    buttons[1].props.onClick()
    byType(h.render(), '../components/ConfirmDialog').props.onConfirm()
    await flush()
    assert.deepEqual(h.requests, [`/api/images/${encodeURIComponent(image.repo_tags[1])}?force=1&expected_image_id=${encodeURIComponent(image.id)}`])
    assert.deepEqual(h.reloads, [0, 1])
    assert.equal(byType(h.render(), '../components/ConfirmDialog').props.spec, null)
  }
})

test('rejected image deletion refreshes both snapshots because the server may have completed it', async () => {
  const h = harness(undefined, new Error('request timed out'))
  const table = byType(h.render(), '../components/DataTable')
  const actions = table.props.columns.find((c) => c.key === 'actions').render({ ...image, used: false })
  nodes(actions).find((n) => n.type === 'button' && n.props.children === '删除').props.onClick()
  byType(h.render(), '../components/ConfirmDialog').props.onConfirm()
  await flush()
  assert.deepEqual(h.reloads, [0, 1])
})

test('matching update requires both the exact image identity and canonical tag', () => {
  const h = harness()
  const current = { ref: 'docker.io/library/alpine:latest', image_id: image.id, status: 'current', update_available: false }
  const find = h.exports.indexImageUpdates([current, { ...current, ref: 'alpine', status: 'unknown' }])
  assert.equal(find(image, 'alpine'), current)
  assert.equal(find({ ...image, id: 'new-image' }, 'alpine'), undefined)
  assert.equal(find(image, 'other:latest'), undefined)
  assert.equal(h.exports.indexImageUpdates([])(image, 'alpine'), undefined)
})
