// 下载原站 CSS 作为视觉复刻的样式基准;同时抽取 CSS 变量与主要选择器。
import { mkdirSync, writeFileSync } from 'node:fs'
const OUT = 'C:\\Users\\Administrator\\Desktop\\deepseek\\dockerman\\.tools\\shots'
const base = 'http://10.0.0.3:8080'
const urls = [
  '/assets/index-Bm09d594.css', '/assets/ResourceWorkbench-8i3PPd9M.css',
  '/assets/AnimatedCheckbox-D5jxGi2J.css', '/assets/DockerSettings-BdnOV0UM.css',
  '/assets/index-CNx86n9r.css',
]
mkdirSync(`${OUT}/css`, { recursive: true })
let all = ''
for (const u of urls) {
  const r = await fetch(base + u, { signal: AbortSignal.timeout(20000) })
  const t = await r.text()
  const name = u.split('/').pop()
  writeFileSync(`${OUT}/css/${name}`, t)
  console.log(name, r.status, t.length, '字节')
  all += `\n/* ==== ${name} ==== */\n` + t
}
writeFileSync(`${OUT}/all.css`, all)
// 抽取 :root / [data-theme] 变量
const vars = [...all.matchAll(/([^}]*\{[^}]*--[\w-]+\s*:[^}]*\})/g)].map(m => m[1]).filter(s => s.includes('--'))
console.log('--- 变量块前 3 个 ---')
vars.slice(0, 3).forEach(v => console.log(v.slice(0, 1500)))
writeFileSync(`${OUT}/vars.txt`, vars.join('\n\n'))
