// 第 12 页:空间清理 —— 建议分级/默认选中/高风险确认
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

console.log('\n[12/12] 空间清理建议分级')
await p.goto(B + '/cleanup', { waitUntil: 'networkidle' })
await p.waitForSelector('.cleanup-group', { timeout: 20000 })
await p.waitForTimeout(800)

const 接口 = await (await fetch(B + '/api/cleanup/candidates')).json()
check('后端返回 recommendation 字段', 接口.groups.every(g => !!g.recommendation), JSON.stringify(接口.groups.map(g => g.recommendation)))
check('后端返回 defaultSelected', 接口.groups.every(g => typeof g.defaultSelected === 'boolean'))
check('有分组默认选中', 接口.groups.some(g => g.defaultSelected))

const 页面 = await p.locator('.page').innerText()
check('显示「建议清理」标签', /建议清理/.test(页面))
check('显示「建议保留」或「可选清理」', /建议保留|可选清理/.test(页面))

// 默认选中的项应被勾选
const 默认数 = 接口.groups.filter(g => g.defaultSelected).flatMap(g => g.items).length
const 已勾选 = await p.locator('.cleanup-row input[type=checkbox]:checked').count()
check('默认选中建议清理的项', 已勾选 === 默认数, `${已勾选} / ${默认数}`)

// 建议筛选
const 建议分段 = p.locator('.segmented').nth(1)
if (await 建议分段.count()) {
  await 建议分段.locator('.seg', { hasText: '建议保留' }).click()
  await p.waitForTimeout(500)
  const 组名 = await p.locator('.cleanup-name').allInnerTexts()
  const 保留组 = 接口.groups.filter(g => g.recommendation === 'keep').map(g => g.group)
  check('按「建议保留」筛选生效', 组名.every(n => 保留组.includes(n)), 组名.join(','))
  await 建议分段.locator('.seg', { hasText: '全部建议' }).click()
  await p.waitForTimeout(400)
} else {
  check('建议筛选分段存在', false, '未找到')
}

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)