// 仪表盘:性能历史弹窗/时间范围/摘要
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

console.log('\n[仪表盘-性能历史]')
const h = await (await fetch(B + '/api/system/metrics/history?days=1')).json()
check('历史接口返回采样点', Array.isArray(h.points), String(h.points?.length))
check('接口含说明文案', /采样/.test(h.note || ''), h.note?.slice(0, 40))
for (const d of [1, 7, 30]) {
  const r = await (await fetch(B + '/api/system/metrics/history?days=' + d)).json()
  check(`days=${d} 可查询`, r.days === d, String(r.days))
}

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/', { waitUntil: 'networkidle' })
await p.waitForTimeout(1000)

check('有「性能历史」按钮', await p.getByRole('button', { name: /性能历史/ }).isVisible())
await p.getByRole('button', { name: /性能历史/ }).click()
await p.waitForTimeout(900)
const 弹窗 = p.locator('.modal')
check('弹窗打开', await 弹窗.isVisible())
const 文本 = await 弹窗.innerText()
check('弹窗标题为性能历史', /性能历史/.test(文本))
check('有时间范围下拉', await 弹窗.locator('select').isVisible())
check('有 24 小时/7 天/30 天选项', (await 弹窗.locator('select option').count()) === 3)

// 切换范围
await 弹窗.locator('select').selectOption('7')
await p.waitForTimeout(700)
check('切换范围后弹窗未关闭', await 弹窗.isVisible())
check('显示采样点数量', /个采样点/.test(await 弹窗.innerText()))

// 有数据时显示摘要;仅 1 点时显示提示
if (h.points?.length > 0) {
  const t = await 弹窗.innerText()
  check('有数据说明或摘要', /采样|CPU|暂无/.test(t), t.slice(0, 80))
} else {
  check('无数据时有引导提示', /暂无可用历史/.test(await 弹窗.innerText()))
}

// 刷新按钮
check('有刷新按钮', await 弹窗.getByRole('button', { name: '刷新' }).isVisible())
await 弹窗.getByRole('button', { name: '关闭' }).click()
await p.waitForTimeout(500)
check('关闭后弹窗消失', !(await p.locator('.modal').isVisible().catch(() => false)))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)