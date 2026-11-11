// 空间清理评估时间来自后端(非前端 new Date)
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

console.log('\n[空间清理-真实评估时间]')
const r = await fetch(B + '/api/cleanup/candidates', { signal: AbortSignal.timeout(30000) })
const d = await r.json()
check('接口 200', r.status === 200, String(r.status))
check('返回 evaluatedAt', !!d.evaluatedAt, String(d.evaluatedAt))
check('evaluatedAt 是合法 ISO 时间', !Number.isNaN(new Date(d.evaluatedAt).getTime()), d.evaluatedAt)
const 偏差 = Math.abs(Date.now() - new Date(d.evaluatedAt).getTime())
check('时间接近当前(60s 内)', 偏差 < 60000, 偏差 + 'ms')

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/cleanup', { waitUntil: 'networkidle' })
await p.waitForTimeout(1000)
const 文本 = await p.locator('.page').innerText()
check('页面显示最近评估', /最近评估/.test(文本), 文本.slice(0, 100))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)