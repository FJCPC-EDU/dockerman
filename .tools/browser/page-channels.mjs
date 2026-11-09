// 第 10 页:设置 —— 通知渠道 CRUD/测试
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(60000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

for (const ch of (await j('GET', '/api/notification-channels')).d || []) {
  await j('DELETE', '/api/notification-channels/' + ch.id)
}
console.log('\n[10/12] 通知渠道')
const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)

const 文本 = await p.locator('.page').innerText()
check('显示「通知渠道管理」卡片', /通知渠道管理/.test(文本))
check('显示添加渠道入口', await p.getByRole('button', { name: /添加渠道/ }).isVisible())

await p.getByRole('button', { name: /添加渠道/ }).click()
await p.waitForTimeout(400)
check('渠道表单出现', await p.locator('.setting-card input[placeholder="渠道名称"]').isVisible())
await p.locator('.setting-card input[placeholder="渠道名称"]').fill('e2e-Webhook')
await p.locator('.setting-card select').last().selectOption('ntfy')
await p.waitForTimeout(300)
check('切换类型后显示对应字段', await p.locator('.setting-card input[placeholder="ntfy Topic"]').isVisible())
await p.locator('.setting-card input[placeholder="ntfy Topic"]').fill('e2e-topic')
await p.locator('.setting-card').filter({ hasText: '通知渠道管理' }).getByRole('button', { name: '保存' }).click()
await p.waitForTimeout(900)
const 列表 = (await j('GET', '/api/notification-channels')).d
check('渠道已创建', 列表?.length === 1, JSON.stringify(列表))
check('渠道类型正确', 列表?.[0]?.type === 'ntfy', 列表?.[0]?.type)

// 停用
const 勾 = p.locator('.setting-card').filter({ hasText: '通知渠道管理' })
  .locator('input[type=checkbox][aria-label^="启用e2e"]').first()
await 勾.click()
await p.waitForTimeout(700)
const 停用 = (await j('GET', '/api/notification-channels')).d
check('停用生效', 停用?.[0]?.enabled === false, JSON.stringify(停用?.[0]?.enabled))
// 删除
for (const ch of 停用 || []) await j('DELETE', '/api/notification-channels/' + ch.id)
check('清理完成', ((await j('GET', '/api/notification-channels')).d || []).length === 0)
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)