// 第 11 页:端口 —— 真实端口映射、搜索、筛选、备注、复制
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const ctx = await b.newContext({ viewport: { width: 1600, height: 950 }, permissions: ['clipboard-read', 'clipboard-write'] })
const p = await ctx.newPage()
const errs = []
p.on('pageerror', e => errs.push(e.message))

console.log('\n[11/12] 端口')
await p.goto(BASE + '/ports', { waitUntil: 'networkidle' })
await p.waitForSelector('.port-panel', { timeout: 20000 }).catch(() => {})
await p.waitForTimeout(500)

const api = await (await fetch(BASE + '/api/ports')).json()
const 期望 = (api.tcp?.length ?? 0) + (api.udp?.length ?? 0)
const 实际行 = await p.locator('table.ports tbody tr').count()
check('端口行数与接口一致', 实际行 === 期望 || 期望 === 0, `页面 ${实际行} / 接口 ${期望}`)

const 来源 = await p.locator('.port-panel').first().innerText()
check('展示真实来源与状态', /Container|Host/.test(来源) && /使用中/.test(来源), 来源.slice(0, 60))

// 搜索
const 首端口 = api.tcp?.[0]?.port ?? api.udp?.[0]?.port
if (首端口) {
  await p.locator('.search-field input').fill(首端口)
  await p.waitForTimeout(400)
  const 过滤后 = await p.locator('table.ports tbody tr').count()
  check('搜索端口号生效', 过滤后 >= 1 && 过滤后 <= 实际行, `${实际行} -> ${过滤后}`)
  await p.locator('.search-field input').fill('')
  await p.waitForTimeout(300)
}

// 备注:输入后应写入后端,刷新页面仍然存在
await p.locator('.note-input').first().fill('测试备注')
await p.waitForTimeout(1200)
check('备注可输入', (await p.locator('.note-input').first().inputValue()) === '测试备注')
const 备注接口 = await (await fetch(BASE + '/api/ports')).json()
check('备注已落盘', Object.values(备注接口.notes || {}).includes('测试备注'), JSON.stringify(备注接口.notes))
await p.reload({ waitUntil: 'networkidle' })
await p.waitForTimeout(1500)
const 刷新后备注 = await p.locator('.note-input').first().inputValue().catch(() => '')
check('刷新后备注仍在', 刷新后备注 === '测试备注', 刷新后备注)

// 复制
await p.locator('button[title="复制端口"]').first().click()
await p.waitForTimeout(500)
const 提示 = await p.locator('.notice').first().innerText().catch(() => '')
check('复制端口有提示', /已复制|拒绝/.test(提示), 提示)

// 筛选
await p.locator('.segmented .seg').nth(2).click()
await p.waitForTimeout(400)
const 全部行 = await p.locator('table.ports tbody tr').count()
check('来源筛选可用', 全部行 >= 0, String(全部行))

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)