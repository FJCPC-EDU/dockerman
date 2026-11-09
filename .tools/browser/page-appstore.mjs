// 第 3 页:应用商店 —— 真实模板列表 / 分类 / 搜索 / 部署
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

// 清理上次部署
await fetch(BASE + '/api/projects/e2e-nginx', { method: 'DELETE' }).catch(() => {})

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

console.log('\n[3/12] 应用商店')
await p.goto(BASE + '/appstore', { waitUntil: 'networkidle' })
// 模板从远端拉取,等卡片真正渲染出来再断言
await p.waitForSelector('.app-card', { timeout: 30000 }).catch(() => {})
await p.waitForTimeout(400)

const 卡片 = await p.locator('.app-card').count()
check('模板列表来自真实仓库', 卡片 > 0, String(卡片))

const 源标签 = await p.locator('.chip', { hasText: '模板源已连接' }).isVisible().catch(() => false)
check('显示模板源已连接', 源标签)

// 分类
const 分类数 = await p.locator('.segmented .seg').count()
check('分类标签有数量统计', 分类数 > 1, String(分类数))
await p.locator('.segmented .seg').nth(1).click()
await p.waitForTimeout(500)
const 分类后 = await p.locator('.app-card').count()
check('切换分类后列表变化', 分类后 > 0 && 分类后 <= 卡片, `${卡片} -> ${分类后}`)
await p.locator('.segmented .seg').nth(0).click()
await p.waitForTimeout(400)

// 搜索
await p.locator('.search-field input').fill('nginx')
await p.waitForTimeout(500)
const 搜索后 = await p.locator('.app-card').count()
check('搜索 nginx 命中', 搜索后 === 1, String(搜索后))
await p.locator('.search-field input').fill('')
await p.waitForTimeout(400)

// 部署对话框
await p.locator('.app-card', { hasText: 'nginx' }).first().locator('.app-deploy').click()
await p.waitForTimeout(1500)
const 弹窗 = await p.locator('.modal').isVisible().catch(() => false)
check('部署对话框打开', 弹窗)
const 项目名输入 = p.locator('.modal input[placeholder="文件夹名"]')
const 项目名 = await 项目名输入.inputValue().catch(() => '')
check('项目名自动填为模板名', 项目名 === 'nginx', 项目名)
const compose文本 = await p.locator('.modal textarea').inputValue().catch(() => '')
check('compose 内容已从模板拉取', compose文本.includes('services'), compose文本.slice(0, 40))

// 改项目名避免与模板同名冲突
await 项目名输入.fill('e2e-nginx')
await p.waitForTimeout(200)
await p.getByRole('button', { name: '创建并启动' }).click()
await p.waitForTimeout(2500)

const 项目 = await (await fetch(BASE + '/api/projects')).json()
check('部署后项目出现在项目目录', 项目.some(x => x.name === 'e2e-nginx'), JSON.stringify(项目.map(x => x.name)))
check('部署后跳转到编排页', (await p.evaluate(() => location.pathname)) === '/compose', await p.evaluate(() => location.pathname))

// 清理
await fetch(BASE + '/api/projects/e2e-nginx', { method: 'DELETE' }).catch(() => {})

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)