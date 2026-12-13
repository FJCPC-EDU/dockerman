import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/cleanup-size.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const module = { exports: {} }
new Function('module', 'exports', compiled)(module, module.exports)
const { fmtCleanupBytes, fmtCleanupLog } = module.exports

test('cleanup sizes use MB/GB only and preserve unknown values', () => {
  assert.equal(fmtCleanupBytes(null), '未知')
  assert.equal(fmtCleanupBytes(undefined), '未知')
  assert.equal(fmtCleanupBytes(Number.NaN), '未知')
  assert.equal(fmtCleanupBytes(-1), '未知')
  assert.equal(fmtCleanupBytes(0), '1 MB')
  assert.equal(fmtCleanupBytes(1024 ** 2 - 1), '1 MB')
  assert.equal(fmtCleanupBytes(1024 ** 2), '1.00 MB')
  assert.equal(fmtCleanupBytes(1.5 * 1024 ** 2), '1.50 MB')
  assert.equal(fmtCleanupBytes(1024 ** 3), '1024.00 MB')
  assert.equal(fmtCleanupBytes(1024 ** 3 + 1), '1.00 GB')
  assert.equal(fmtCleanupBytes(1.5 * 1024 ** 3), '1.50 GB')
})

test('cleanup log size strings are normalized without altering unrelated log text', () => {
  assert.equal(fmtCleanupLog('对象大小 0 MB'), '对象大小 1 MB')
  assert.equal(fmtCleanupLog('对象大小 约 0.50 MB ≈ 0.00 GB'), '对象大小 1 MB')
  assert.equal(fmtCleanupLog('对象大小 约 1.00 MB ≈ 0.00 GB'), '对象大小 1.00 MB')
  assert.equal(fmtCleanupLog('构建缓存实际回收 约 1536.00 MB ≈ 1.50 GB'), '构建缓存实际回收 1.50 GB')
  assert.equal(fmtCleanupLog('合计已删除 2 个对象；原因：未知'), '合计已删除 2 个对象；原因：未知')
})
