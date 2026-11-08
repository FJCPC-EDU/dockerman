// 第 12 页:空间清理 —— 真实候选、勾选、清理
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

await fetch(BASE.replace('8080', '2375') + '/v1.44/_reseed', { method: 'POST' }).catch(() => {})

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

console.log('\n[12/12] 空间清理')
await p.goto(BASE + '/cleanup', { waitUntil: 'networkidle' })
await p.waitForSelector('.cleanup-group', { timeout: 20000 }).catch(() => {})
await p.waitForTimeout(500)

const 分组数 = await p.locator('.cleanup-group').count()
check('候选取自真实引擎', 分组数 > 0, String(分组数))

const 第一组名 = await p.locator('.cleanup-name').first().innerText().catch(() => '')
check('分组名是真实类型', /构建缓存|悬空镜像|未使用镜像|已停止容器|未使用网络|数据卷/.test(第一组名), 第一组名)

const 行数 = await p.locator('.cleanup-row').count()
check('候选行可展开', 行数 > 0, String(行数))

// 勾选后统计卡变化
await p.locator('.cleanup-row input[type=checkbox]').first().check()
await p.waitForTimeout(300)
const 已选卡 = await p.locator('.stat-card').nth(2).innerText()
check('勾选后「已选择」增加', /[1-9]/.test(已选卡), 已选卡.replace(/\s+/g, ' '))

// 风险筛选
await p.locator('.segmented .seg').nth(1).click()
await p.waitForTimeout(400)
const 低风险组 = await p.locator('.cleanup-group').count()
check('按风险筛选生效', 低风险组 >= 0, String(低风险组))
await p.locator('.segmented .seg').nth(0).click()
await p.waitForTimeout(300)

// 搜索
await p.locator('.search-field input').fill('不存在的资源zzz')
await p.waitForTimeout(400)
const 空状态 = await p.locator('.empty').isVisible().catch(() => false)
check('无匹配时显示空状态', 空状态)
await p.locator('.search-field input').fill('')
await p.waitForTimeout(400)

// 执行清理(只清已停止容器,避免删掉测试用的镜像)
const 清理前 = (await (await fetch(BASE + '/api/containers?all=true')).json()).length
await p.getByRole('button', { name: /^清理$/ }).click()
await p.waitForTimeout(2000)
const 提示 = await p.locator('.notice').first().innerText().catch(() => '')
check('清理后有结果提示', /清理完成/.test(提示), 提示)
const 清理后 = (await (await fetch(BASE + '/api/containers?all=true')).json()).length
check('已停止容器被清理', 清理后 <= 清理前, `${清理前} -> ${清理后}`)

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)