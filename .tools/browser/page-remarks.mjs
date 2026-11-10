// 容器备注 + 设置页内网地址:接口 + UI
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(30000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

console.log('\n[容器备注 + 内网地址]')
await j('PUT', '/api/container-remarks/e2e-remark', { remark: '' })
let r = await j('PUT', '/api/container-remarks/e2e-remark', { remark: '端到端备注' })
check('保存备注返回 200', r.s === 200, String(r.s))
r = await j('GET', '/api/container-remarks')
check('读回备注', r.d?.['e2e-remark'] === '端到端备注', JSON.stringify(r.d))
r = await j('PUT', '/api/container-remarks/bad name!', { remark: 'x' })
check('非法容器名被拒', r.s === 400, String(r.s))
await j('PUT', '/api/container-remarks/e2e-remark', { remark: '' })

r = await j('GET', '/api/settings/lan-addresses')
check('内网地址接口返回数组', Array.isArray(r.d?.addresses), JSON.stringify(r.d))
check('地址非空且非回环', (r.d?.addresses || []).every(a => !a.startsWith('127.')), JSON.stringify(r.d?.addresses))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

// 容器页备注列 + 编辑弹窗
await p.goto(B + '/containers', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
const 表头 = await p.locator('table.data thead').innerText()
check('容器列表有「备注」列', /备注/.test(表头), 表头.replace(/\s+/g, ' '))
const 添加按钮 = await p.locator('table.data button[title="点击编辑备注"]').count()
check('每行可点编辑备注', 添加按钮 >= 1, String(添加按钮))
await p.locator('table.data button[title="点击编辑备注"]').first().click()
await p.waitForTimeout(500)
check('备注弹窗打开', await p.locator('.modal').isVisible())
await p.locator('.modal textarea').fill('面板备注测试')
await p.locator('.modal').getByRole('button', { name: '保存' }).click()
await p.waitForTimeout(1000)
const 表格文本 = await p.locator('table.data').innerText()
check('备注显示在列表', /面板备注测试/.test(表格文本), 表格文本.slice(0, 120))

// 设置页内网地址
await p.goto(B + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
const 设置文本 = await p.locator('.page').innerText()
check('设置页显示内网地址区块', /内网地址/.test(设置文本))
check('显示检测到的 IP', /\d+\.\d+\.\d+\.\d+/.test(设置文本), 设置文本.slice(0, 100))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)