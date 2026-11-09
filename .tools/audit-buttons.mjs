// 审计:找出没有 onClick 的按钮,以及仍是占位实现的调用
import fs from 'node:fs'
import path from 'node:path'

const root = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src'
const files = []
const walk = dir => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (/\.tsx?$/.test(e.name)) files.push(p)
  }
}
walk(root)

console.log('=== 没有 onClick 的 <button> ===')
let n1 = 0
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8')
  const lines = src.split('\n')
  lines.forEach((line, i) => {
    const re = /<button\b[^>]*>/g
    let m
    while ((m = re.exec(line))) {
      const tag = m[0]
      // 跨行的 onClick 在下一行,简单看上下文 3 行
      const ctx = lines.slice(i, i + 4).join(' ')
      if (/onClick|type="submit"/.test(ctx)) continue
      // 跳过 Button 组件(ui.tsx 内部)
      if (/ui\.tsx$/.test(f)) continue
      console.log(`${path.relative(root, f)}:${i + 1}: ${tag.slice(0, 110)}`)
      n1++
    }
  })
}
console.log(`共 ${n1} 个`)

console.log('\n=== 仍是占位/未实现的提示 ===')
let n2 = 0
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8')
  src.split('\n').forEach((line, i) => {
    if (/尚未接入|未实现|需引擎支持|商业版|暂不可用|Promise\.resolve\(\)/.test(line)) {
      console.log(`${path.relative(root, f)}:${i + 1}: ${line.trim().slice(0, 120)}`)
      n2++
    }
  })
}
console.log(`共 ${n2} 处`)