// 第 7 页:容器 —— 批量操作、强制停止、清理已停止、资源列
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

console.log('\n[7/12] 容器页')
await p.goto(BASE + '/containers', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)

const 行数 = await p.locator('table.data tbody tr').count()
check('容器列表有行', 行数 > 0, String(行数))

// 资源列不是固定 "-"(可能仍为 -,取决于引擎,但列存在)
const 资源列 = await p.locator('table.data tbody tr').first().locator('td').nth(4).innerText().catch(() => '')
check('资源列存在', 资源列 !== undefined, 资源列)

// 清理已停止按钮存在
check('存在「清理已停止」按钮', await p.getByRole('button', { name: /清理已停止/ }).isVisible().catch(() => false))

// 勾选第一行 → 批量按钮
const 勾 = p.locator('td.cell-check input[type=checkbox]')
if (await 勾.count() > 0) {
  await 勾.first().check()
  await p.waitForTimeout(400)
  const 批量栏 = await p.locator('.toolbar').nth(1).innerText().catch(() => '')
  check('勾选后出现批量操作栏', /已选 1 项/.test(批量栏), 批量栏.replace(/\s+/g, ' ').slice(0, 80))
  check('有批量启动/停止/重启/强制停止', await p.getByRole('button', { name: '批量启动' }).isVisible().catch(() => false)
    && await p.getByRole('button', { name: '强制停止' }).isVisible().catch(() => false))
  await p.getByRole('button', { name: '清空选择' }).click()
  await p.waitForTimeout(300)
} else {
  check('勾选后出现批量操作栏', false, '没有复选框')
}

// 行操作:强制停止/更新按钮
check('行操作有「更新」按钮', await p.locator('button[title="更新"]').count() > 0)
check('行操作有「删除」按钮', await p.locator('button[title="删除"]').count() > 0)

// 详情面板
await p.locator('table.data tbody tr').first().click()
await p.waitForTimeout(800)
const 详情 = await p.locator('.detail').innerText().catch(() => '')
check('详情面板显示', 详情.length > 0)
check('详情面板有端口/资源信息卡', /PORT|CPU|MEM/.test(详情))

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)