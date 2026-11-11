// 导航重建:清理孤儿覆盖项 + UI 按钮
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(30000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

console.log('\n[导航-重建]')
// 制造孤儿覆盖项(指向不存在的容器)
await j('PUT', '/api/navigation/e2e-ghost', { title: '幽灵入口', lanUrl: 'http://ghost', category: '未分类' })
let nav = await j('GET', '/api/navigation')
check('孤儿覆盖项出现在导航', (nav.d || []).some(x => x.container === 'e2e-ghost'), JSON.stringify(nav.d).slice(0, 120))

let r = await j('POST', '/api/navigation/rebuild')
check('重建接口 200', r.s === 200, String(r.s))
check('返回 removed 与 orphans', typeof r.d?.removed === 'number' && Array.isArray(r.d?.orphans), JSON.stringify(r.d))
check('清理了幽灵项', (r.d?.orphans || []).includes('e2e-ghost'), JSON.stringify(r.d?.orphans))
nav = await j('GET', '/api/navigation')
check('重建后幽灵项消失', !(nav.d || []).some(x => x.container === 'e2e-ghost'))
// 二次重建应无孤儿
r = await j('POST', '/api/navigation/rebuild')
check('二次重建 removed=0', r.d?.removed === 0, JSON.stringify(r.d))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/navigation', { waitUntil: 'networkidle' })
await p.waitForTimeout(1000)
check('有「重建导航」按钮', await p.getByRole('button', { name: /重建导航/ }).count() >= 1)
if (await p.getByRole('button', { name: /重建导航/ }).count()) {
  await p.getByRole('button', { name: /重建导航/ }).first().click()
  await p.waitForTimeout(900)
  const 文本 = await p.locator('.page').innerText()
  check('点击后有反馈', /重建|清理|失效/.test(文本), 文本.slice(0, 100))
}
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)