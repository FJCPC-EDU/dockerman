import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
p.on('dialog', d => d.accept())
const errs = []
p.on('pageerror', e => errs.push(e.message))

console.log('\n[11/12] 端口范围')
await p.goto(B + '/ports', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)

check('存在「范围设置」按钮', await p.getByRole('button', { name: '范围设置' }).isVisible())
await p.getByRole('button', { name: '范围设置' }).click()
await p.waitForTimeout(400)
check('范围弹窗打开', await p.locator('.modal').isVisible())
const 输入 = p.locator('.modal input[type=number]')
check('有起止两个输入框', await 输入.count() === 2, String(await 输入.count()))
await 输入.nth(0).fill('8000')
await 输入.nth(1).fill('9000')
await p.locator('.modal').getByRole('button', { name: '保存' }).click()
await p.waitForTimeout(700)
const kv = await (await fetch(B + '/api/settings/kv')).json()
check('范围持久化到 KV', (kv['ports.range'] || '').includes('8000'), kv['ports.range'])
const 卡 = await p.locator('.stat-card').nth(3).innerText()
check('统计卡显示新范围', /8000-9000/.test(卡), 卡.replace(/\s+/g, ' '))
// 刷新后仍在
await p.reload({ waitUntil: 'networkidle' })
await p.waitForTimeout(1000)
const 卡2 = await p.locator('.stat-card').nth(3).innerText()
check('刷新后范围仍生效', /8000-9000/.test(卡2), 卡2.replace(/\s+/g, ' '))
// 重置
await p.getByRole('button', { name: '范围设置' }).click()
await p.waitForTimeout(300)
await p.locator('.modal').getByRole('button', { name: '重置默认' }).click()
await p.waitForTimeout(600)
const 卡3 = await p.locator('.stat-card').nth(3).innerText()
check('重置回 0-65535', /0-65535/.test(卡3), 卡3.replace(/\s+/g, ' '))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)