import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url), ts = require('typescript')
function load(path) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)(require, module, module.exports)
  return module.exports
}

const { indentLines, insertSpaces, commentLines, alignmentProblems } = load('compose-editor.ts')

// 1) Tab 在光标处插入两个空格（不改动其它内容）
const doc = 'services:\n  web:\n    image: a:1'
const caret = doc.indexOf('image')
const inserted = insertSpaces(doc, caret, caret)
assert.equal(inserted.text.slice(0, caret + 2), doc.slice(0, caret) + '  ')
assert.equal(inserted.caret, caret + 2)
assert.equal(inserted.text.replace(/ {2}/g, ' ').replace(/\s/g, ''), doc.replace(/\s/g, ''))

// 2) 选中多行 Tab 全部缩进，Shift+Tab 全部反缩进回到原状
const two = 'name: x\nport: 1'
const indented = indentLines(two, 0, two.length, false)
assert.equal(indented.text, '  name: x\n  port: 1')
assert.deepEqual(indentLines(indented.text, 0, indented.text.length, true).text, two)

// 3) 反缩进只吃自身缩进，不越过第一列
assert.equal(indentLines('  a: 1\nb: 2', 0, 9, true).text, 'a: 1\nb: 2')
assert.equal(indentLines('a: 1', 0, 4, true).text, 'a: 1')

// 4) Ctrl+K+C 注释选中行；再按一次取消
const block = 'services:\n  web:\n    image: a:1'
const commented = commentLines(block, 0, block.length)
assert.equal(commented.text, '# services:\n  # web:\n    # image: a:1')
assert.deepEqual(commentLines(commented.text, 0, commented.text.length).text, block)
// 只注释光标所在行，并保留原有缩进（注释符跟在缩进之后）
assert.equal(commentLines(block, block.indexOf('web'), block.indexOf('web')).text, 'services:\n  # web:\n    image: a:1')
// 空行不被打上注释符
assert.equal(commentLines('a: 1\n\nb: 2', 0, 9).text, '# a: 1\n\n# b: 2')

// 5) 对齐校验：Tab 与奇数缩进都要报出来，正常缩进通过
assert.deepEqual(alignmentProblems('services:\n  web:\n    image: a:1\n'), [])
assert.deepEqual(alignmentProblems('services:\n\tweb: 1'), ['第 2 行含 Tab'])
assert.deepEqual(alignmentProblems('services:\n   web: 1'), ['第 2 行缩进 3 空格，非 2 的倍数'])
assert.deepEqual(alignmentProblems('# 注释\n\n   '), [])

console.log('COMPOSE_EDITOR_PASS')