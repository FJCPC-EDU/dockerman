// 界面按钮端到端:弹窗、搜索、筛选、翻页、清理等交互。
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const APP = 'http://127.0.0.1:8080'
const ENGINE = 'http://127.0.0.1:2375'
await fetch(ENGINE + '/v1.44/_reseed', { method: 'POST' }).catch(() => {})

let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`✓ ${n}`)) : (fail++, console.log(`✗ ${n} ${d}`))
const api = async p => (await fetch(APP + p)).json()

const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } })
page.on('dialog', d => d.accept())
const errs = []
page.on('pageerror', e => errs.push(e.message))

// ---------- 容器:新建弹窗 ----------
await page.goto(APP + '/containers', { waitUntil: 'networkidle' })
await page.waitForTimeout(300)
const 容器前 = (await api('/api/containers?all=true')).length
await page.getByRole('button', { name: /新建容器/ }).click()
await page.waitForTimeout(200)
check('新建容器弹窗打开', await page.locator('.modal').isVisible())
await page.locator('.modal input').nth(0).fill('ui-box')
await page.locator('.modal input').nth(1).fill('alpine:3.19')
await page.locator('.modal').getByRole('button', { name: '创建' }).click()
await page.waitForTimeout(800)
const 容器后 = (await api('/api/containers?all=true')).length
check('创建后容器数 +1', 容器后 === 容器前 + 1, `${容器前} -> ${容器后}`)
check('弹窗已关闭', !(await page.locator('.modal').isVisible().catch(() => false)))

// ---------- 容器:搜索过滤 ----------
await page.locator('.search-field input').fill('ui-box')
await page.waitForTimeout(300)
const 搜索后行数 = await page.locator('table.data tbody tr').count()
check('搜索后只剩匹配行', 搜索后行数 === 1, String(搜索后行数))
await page.locator('.search-field input').fill('不存在的名字zzz')
await page.waitForTimeout(300)
const 空结果 = await page.locator('.empty').isVisible().catch(() => false)
check('无匹配时显示空状态', 空结果)
await page.locator('.search-field input').fill('')
await page.waitForTimeout(300)

// ---------- 卷:新建弹窗 ----------
await page.goto(APP + '/volumes', { waitUntil: 'networkidle' })
await page.waitForTimeout(300)
await page.getByRole('button', { name: /新建卷/ }).click()
await page.waitForTimeout(200)
await page.locator('.modal input').nth(0).fill('ui-vol')
await page.locator('.modal').getByRole('button', { name: '创建' }).click()
await page.waitForTimeout(800)
const 卷 = await api('/api/volumes')
check('新建卷出现在列表', 卷.some(v => v.Name === 'ui-vol'), JSON.stringify(卷.map(v => v.Name)))

// ---------- 网络:新建弹窗 ----------
await page.goto(APP + '/networks', { waitUntil: 'networkidle' })
await page.waitForTimeout(300)
await page.getByRole('button', { name: /新建网络/ }).click()
await page.waitForTimeout(200)
await page.locator('.modal input').nth(0).fill('ui-net')
await page.locator('.modal').getByRole('button', { name: '创建' }).click()
await page.waitForTimeout(800)
const 网 = await api('/api/networks')
check('新建网络出现在列表', 网.some(n => n.Name === 'ui-net'), JSON.stringify(网.map(n => n.Name)))

// ---------- 清理页:选择 + 清理 ----------
await page.goto(APP + '/cleanup', { waitUntil: 'networkidle' })
await page.waitForTimeout(300)
const 候选行 = await page.locator('.cleanup-row').count()
check('清理页有候选行', 候选行 > 0, String(候选行))
await page.locator('.cleanup-row input[type=checkbox]').first().check()
await page.waitForTimeout(200)
const 已选统计 = await page.locator('.stat-card').nth(2).innerText()
check('勾选后统计卡显示已选数量', /1/.test(已选统计), 已选统计.replace(/\s+/g, ' '))
await page.getByRole('button', { name: /^清理$/ }).click()
await page.waitForTimeout(1200)
const 清理提示 = await page.locator('.notice').first().innerText().catch(() => '')
check('清理后显示结果提示', /清理完成|已删除|释放/.test(清理提示), 清理提示)

// ---------- 分页:每页条数 ----------
await page.goto(APP + '/containers', { waitUntil: 'networkidle' })
await page.waitForTimeout(300)
await page.locator('.pager select').selectOption('10')
await page.waitForTimeout(300)
check('每页选择器可切换', await page.locator('.pager select').inputValue() === '10')

// ---------- 排序 ----------
await page.goto(APP + '/images', { waitUntil: 'networkidle' })
await page.waitForTimeout(300)
const 排序前 = await page.locator('table.data tbody tr td:nth-child(2)').allInnerTexts()
await page.locator('.sort-select').selectOption({ label: '按大小' })
await page.waitForTimeout(300)
const 排序后 = await page.locator('table.data tbody tr td:nth-child(2)').allInnerTexts()
check('排序改变行顺序', JSON.stringify(排序前) !== JSON.stringify(排序后), `${排序前} -> ${排序后}`)

check('全程无 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '))

await browser.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)