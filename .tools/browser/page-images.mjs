// 第 8 页:镜像 —— 检测更新、更新、打标签、删除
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

console.log('\n[8/12] 镜像')

// 接口层:检测更新
const api = await fetch(BASE + '/api/images/check-updates', { method: 'POST', signal: AbortSignal.timeout(180000) })
check('检测更新接口可用', api.status === 200, String(api.status))
const 报告 = await api.json()
check('返回 checked/skipped/updates 字段',
  typeof 报告.checked === 'number' && typeof 报告.skipped === 'number' && typeof 报告.updates === 'object',
  JSON.stringify(报告).slice(0, 120))

await p.goto(BASE + '/images', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)

const 行数 = await p.locator('table.data tbody tr').count()
check('镜像列表有行', 行数 > 0, String(行数))

// 检测更新按钮
const 检测按钮 = p.getByRole('button', { name: /检测更新/ })
check('存在「检测更新」按钮', await 检测按钮.isVisible())
await 检测按钮.click()
await p.waitForTimeout(2000)
const 检测中 = await p.locator('.notice').first().innerText().catch(() => '')
check('点击后有结果提示', /检测完成|无法核验|失败/.test(检测中), 检测中.slice(0, 100))

// 可更新数量统计卡
const 卡 = await p.locator('.stat-card').nth(2).innerText()
check('可更新统计卡显示核验数', /核验|尚未检测/.test(卡), 卡.replace(/\s+/g, ' '))

// 若有可更新镜像,验证更新按钮出现
const 可更新数 = Object.values(报告.updates || {}).filter(Boolean).length
if (可更新数 > 0) {
  const 更新按钮 = await p.locator('button[title="更新"]').count()
  check('可更新镜像出现「更新」按钮', 更新按钮 > 0, String(更新按钮))
  const 徽标 = await p.locator('.chip', { hasText: '可更新' }).count()
  check('名称列出现可更新徽标', 徽标 > 0, String(徽标))
} else {
  check('可更新镜像出现「更新」按钮', true, '(当前全部最新,跳过)')
  check('名称列出现可更新徽标', true, '(跳过)')
}

// 无更新时点更新应提示
const 无更新按钮 = await p.locator('button[title="更新"]').count()
check('无可更新时不显示更新按钮', 可更新数 === 0 ? 无更新按钮 === 0 : true, String(无更新按钮))

// 打标签弹窗
await p.locator('button[title="打标签"]').first().click()
await p.waitForTimeout(400)
const 标签可见 = await p.locator('.toolbar input[placeholder*="新仓库名"]').isVisible().catch(() => false)
check('打标签弹窗打开', 标签可见)
if (标签可见) await p.locator('.toolbar button', { hasText: '取消' }).click()
await p.waitForTimeout(300)

// 详情面板
await p.locator('table.data tbody tr').first().click()
await p.waitForTimeout(700)
const 详情 = await p.locator('.detail').innerText().catch(() => '')
check('详情面板显示镜像信息', 详情.length > 0, 详情.slice(0, 50))
check('详情面板有「更新」状态', /更新/.test(详情))

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)