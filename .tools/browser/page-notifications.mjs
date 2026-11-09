// 顶栏通知中心:真实未读数/列表/标记已读/删除/清空
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(120000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

console.log('\n[通知中心]')
await j('DELETE', '/api/notifications')
// 制造一条通知
await j('POST', '/api/images/check-updates')
const sum = (await j('GET', '/api/notifications/summary')).d
check('后端产生未读通知', sum?.unread >= 1, JSON.stringify(sum))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/', { waitUntil: 'networkidle' })
await p.waitForTimeout(1000)

const 铃铛 = p.locator('button[aria-label="查看通知"]')
const 徽标 = await 铃铛.locator('.badge-dot').innerText().catch(() => '')
check('铃铛显示真实未读数', Number(徽标) >= 1, 徽标)

await 铃铛.click()
await p.waitForTimeout(800)
check('通知面板打开', await p.locator('.notify-panel').isVisible())
const 条数 = await p.locator('.notify-item').count()
check('面板列出通知', 条数 >= 1, String(条数))
check('面板有「全部已读」', await p.getByRole('button', { name: '全部已读' }).isVisible())

// 标记已读
await p.getByRole('button', { name: '全部已读' }).click()
await p.waitForTimeout(800)
const sum2 = (await j('GET', '/api/notifications/summary')).d
check('全部已读生效', sum2?.unread === 0, JSON.stringify(sum2))
const 徽标2 = await 铃铛.locator('.badge-dot').count()
check('铃铛未读徽标消失', 徽标2 === 0, String(徽标2))

// 清空
await p.getByRole('button', { name: '清空' }).click()
await p.waitForTimeout(700)
const sum3 = (await j('GET', '/api/notifications/summary')).d
check('清空通知生效', sum3?.total === 0, JSON.stringify(sum3))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)