import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = await readFile(new URL('../src/lib.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const module = { exports: {} }
const hooks = { useCallback: () => {}, useEffect: () => {}, useRef: () => {}, useState: () => {} }
new Function('require', 'module', 'exports', compiled)(
  (id) => id === './api' ? { ApiError: class extends Error {} } : id === 'react' ? hooks : require(id),
  module, module.exports,
)
const { fmtMemBytes } = module.exports

test('memory usage shows one unit with two decimals on a single line', () => {
  assert.equal(fmtMemBytes(1.23 * 1024 ** 2), '1.23MB')
  assert.equal(fmtMemBytes(109.12 * 1024 ** 2), '109.12MB')
  assert.equal(fmtMemBytes(1.23 * 1024 ** 3), '1.23GB')
  assert.equal(fmtMemBytes(31.13 * 1024 ** 3), '31.13GB')
  assert.equal(fmtMemBytes(0), '0.00MB')
  assert.equal(fmtMemBytes(1024 ** 2), '1.00MB')
  assert.equal(fmtMemBytes(1023.99 * 1024 ** 2), '1023.99MB')
  assert.equal(fmtMemBytes(1024 ** 3 - 6 * 1024), '1023.99MB')
  assert.equal(fmtMemBytes(1024 ** 3), '1.00GB')
  assert.equal(fmtMemBytes(1024 ** 3 - 1), '1.00GB', 'values that round up to 1024.00 MB switch to GB instead of showing “1024.00MB”')
  for (const value of [0, 1, 512, 1.23 * 1024 ** 2, 109.12 * 1024 ** 2, 1023.99 * 1024 ** 2, 1024 ** 3 - 6 * 1024, 1024 ** 3, 1024 ** 3 - 1, 31.13 * 1024 ** 3, 128 * 1024 ** 3]) {
    assert.match(fmtMemBytes(value), /^\d+\.\d{2}(MB|GB)$/, `single-line two-decimal value for ${value}`)
  }
})

test('memory usage keeps unknown values unknown', () => {
  for (const value of [null, undefined, Number.NaN, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) assert.equal(fmtMemBytes(value), '未知')
})
