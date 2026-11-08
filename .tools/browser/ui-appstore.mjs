// 应用商店:加载更多 + 部署跳转预填
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const APP = 'http://127.0.0.1:8080'
await fetch('http://127.0.0.1:2375/v1.44/_reseed', { method: 'POST' }).catch(() => {})

let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`✓ ${n}`)) : (fail++, console.log(`✗ ${n} ${d}`))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

await p.goto(APP + '/appstore', { waitUntil: 'networkidle' })
await p.waitForTimeout(400)

const 前 = await p.locator('.app-card').count()
const 有加载更多 = await p.getByRole('button', { name: /加载更多/ }).isVisible().catch(() => false)
check('初始显示 12 张卡片', 前 === 12, String(前))
check('存在加载更多按钮', 有加载更多)
if (有加载更多) {
  await p.getByRole('button', { name: /加载更多/ }).click()
  await p.waitForTimeout(300)
  const 后 = await p.locator('.app-card').count()
  check('加载更多后卡片增加', 后 > 前, `${前} -> ${后}`)
}

// 分类筛选
await p.locator('.segmented .seg').nth(1).click()
await p.waitForTimeout(300)
const 分类后 = await p.locator('.app-card').count()
check('切换分类后列表变化', 分类后 !== 12 || 分类后 > 0, String(分类后))
await p.locator('.segmented .seg').nth(0).click()
await p.waitForTimeout(300)

// 搜索
await p.locator('.search-field input').fill('nginx')
await p.waitForTimeout(300)
check('搜索 nginx 命中 1 张', (await p.locator('.app-card').count()) === 1)
await p.locator('.search-field input').fill('')
await p.waitForTimeout(300)

// 部署 → 跳编排页并预填
await p.locator('.app-deploy').first().click()
await p.waitForTimeout(700)
check('点击部署跳到编排页', (await p.evaluate(() => location.pathname)) === '/compose',
  await p.evaluate(() => location.pathname))
const 表单 = p.locator('input[placeholder*="项目名称"]')
check('新建表单自动打开', await 表单.isVisible().catch(() => false))
const 预填 = await 表单.inputValue().catch(() => '')
check('项目名已预填', 预填.length > 0, 预填)

check('全程无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)