// 仪表盘系统事件:真实事件流(非硬编码)/点击复制
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(120000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

console.log('\n[仪表盘-系统事件]')
await j('DELETE', '/api/notifications')
// 制造事件
await j('POST', '/api/images/check-updates')
const ev = (await j('GET', '/api/system/events')).d
check('接口返回事件数组', Array.isArray(ev), JSON.stringify(ev).slice(0, 80))
check('事件由真实操作产生', ev?.length >= 1, String(ev?.length))
check('事件含类型/消息/时间', !!ev?.[0]?.message && !!ev?.[0]?.time, JSON.stringify(ev?.[0]).slice(0, 100))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const ctx = await b.newContext({ viewport: { width: 1600, height: 950 }, permissions: ['clipboard-read', 'clipboard-write'] })
const p = await ctx.newPage()
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
const 事件数 = await p.locator('.events-panel .event').count()
check('仪表盘渲染真实事件', 事件数 === ev?.length, `${事件数}/${ev?.length}`)
const 文本 = await p.locator('.events-panel').innerText()
check('显示事件消息', (ev?.[0]?.message || '').slice(0, 10).length > 0 && 文本.includes(ev[0].message.slice(0, 10)), 文本.slice(0, 80))

// 点击复制
await p.locator('.events-panel .event').first().click()
await p.waitForTimeout(500)
const 提示 = await p.locator('.notice').first().innerText().catch(() => '')
check('点击复制有反馈', /已复制|拒绝/.test(提示), 提示)

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await j('DELETE', '/api/notifications')
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)