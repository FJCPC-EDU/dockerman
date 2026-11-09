// 第 8 页:镜像 —— 检测更新/更新/导入导出/构建历史/批量删除/运行容器
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.dismiss())

console.log('\n[8/12] 镜像')
const 报告 = await (await fetch(BASE + '/api/images/check-updates', { method: 'POST', signal: AbortSignal.timeout(180000) })).json()
check('检测更新接口可用', typeof 报告.checked === 'number', JSON.stringify(报告).slice(0, 80))

await p.goto(BASE + '/images', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
const 行数 = await p.locator('table.data tbody tr').count()
check('镜像列表有行', 行数 > 0, String(行数))

// 工具栏按钮
check('存在「检测更新」按钮', await p.getByRole('button', { name: /检测更新/ }).isVisible())
check('存在「导入」按钮', await p.getByRole('button', { name: /^导入/ }).isVisible())
check('存在「拉取镜像」按钮', await p.getByRole('button', { name: /拉取镜像/ }).isVisible())

// 构建历史弹窗
await p.locator('button[title="构建历史"]').first().click()
await p.waitForTimeout(900)
check('构建历史弹窗打开', await p.locator('.modal').isVisible().catch(() => false))
check('历史层有内容', (await p.locator('.history-row').count()) > 0, String(await p.locator('.history-row').count()))
await p.locator('.modal-foot button', { hasText: '关闭' }).click()
await p.waitForTimeout(300)

// 导出按钮(不真的下载,只验证存在)
check('行操作有「导出」按钮', (await p.locator('button[title="导出"]').count()) > 0)

// 批量删除栏
const 勾 = p.locator('td.cell-check input[type=checkbox]')
await 勾.first().check()
await p.waitForTimeout(400)
check('勾选出现批量删除', await p.getByRole('button', { name: '批量删除' }).isVisible().catch(() => false))
await p.getByRole('button', { name: '清空选择' }).click()
await p.waitForTimeout(300)

// 详情面板新按钮
await p.locator('table.data tbody tr').first().click()
await p.waitForTimeout(700)
const 详情 = await p.locator('.detail').innerText().catch(() => '')
check('详情有「运行」按钮', /运行/.test(详情))
check('详情有「导出」按钮', /导出/.test(详情))
check('详情有「构建历史」按钮', /构建历史/.test(详情))

// 检测更新按钮点击
await p.getByRole('button', { name: /检测更新/ }).click()
await p.waitForTimeout(3000)
const 提示 = await p.locator('.notice').first().innerText().catch(() => '')
check('检测更新有结果提示', /检测完成|无法核验/.test(提示), 提示.slice(0, 80))

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)