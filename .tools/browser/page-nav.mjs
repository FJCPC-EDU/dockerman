// 第 2 页:导航页 —— 条目来自容器端口,可修改标题与访问地址
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

// 清掉历史覆盖
for (const it of await (await fetch(BASE + '/api/navigation')).json()) {
  if (it.overridden) await fetch(`${BASE}/api/navigation/${encodeURIComponent(it.container)}`, { method: 'DELETE' })
}

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.dismiss())
await p.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null } })

console.log('\n[2/12] 导航页')
await p.goto(BASE + '/navigation', { waitUntil: 'networkidle' })
await p.waitForTimeout(1000)

// 条目来自容器端口
const 预期 = await (await fetch(BASE + '/api/navigation')).json()
const 卡片数 = await p.locator('.nav-app').count()
check('条目由容器端口生成', 卡片数 === 预期.length && 卡片数 > 0, `页面 ${卡片数} / 接口 ${预期.length}`)
check('没有手动添加入口', !(await p.getByRole('button', { name: /添加应用/ }).isVisible().catch(() => false)))

const 首个 = 预期[0]
check('条目显示容器名', (await p.locator('.nav-app-name').first().innerText()) === 首个.title, 首个.title)

// 打开链接
await p.locator('.nav-app-link').first().click()
await p.waitForTimeout(300)
const 打开 = await p.evaluate(() => window.__opened)
check('点击可打开地址', 打开.length > 0 && /^http/.test(打开[0]), JSON.stringify(打开))

// 修改路径
await p.locator('button[title="修改地址"]').first().click()
await p.waitForTimeout(400)
check('编辑弹窗打开', await p.locator('.modal').isVisible())
await p.locator('.modal input').nth(0).fill('自定义名字')
await p.locator('.modal input').nth(1).fill('http://10.0.0.9:9999')
await p.locator('.modal').getByRole('button', { name: '保存' }).click()
await p.waitForTimeout(1200)

const 改后 = await (await fetch(BASE + '/api/navigation')).json()
const 目标 = 改后.find(x => x.container === 首个.container)
check('标题已保存', 目标?.title === '自定义名字', JSON.stringify(目标?.title))
check('地址已保存', 目标?.lanUrl === 'http://10.0.0.9:9999', JSON.stringify(目标?.lanUrl))
check('标记为已修改', 目标?.overridden === true)

// 刷新后仍在
await p.reload({ waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
const 卡片文本 = await p.locator('.nav-app', { hasText: '自定义名字' }).count()
check('刷新后覆盖项仍生效', 卡片文本 === 1, String(卡片文本))
const 地址 = await p.locator('.nav-app', { hasText: '自定义名字' }).locator('.nav-app-link').getAttribute('title')
check('打开地址用的是覆盖后的', 地址 === 'http://10.0.0.9:9999', String(地址))

// 恢复自动
await p.locator('.nav-app', { hasText: '自定义名字' }).locator('button[title="恢复自动地址"]').click()
await p.waitForTimeout(1200)
const 恢复后 = await (await fetch(BASE + '/api/navigation')).json()
const 恢复项 = 恢复后.find(x => x.container === 首个.container)
check('恢复后回到自动地址', 恢复项?.overridden === false, JSON.stringify(恢复项?.lanUrl))

// 只看已修改
await p.locator('.toolbar .btn', { hasText: '只看已修改' }).click()
await p.waitForTimeout(600)
const 过滤后 = await p.locator('.nav-app').count()
check('只看已修改过滤生效', 过滤后 === 0, String(过滤后))

// 搜索
await p.locator('.toolbar .btn', { hasText: '只看已修改' }).click()
await p.waitForTimeout(400)
await p.locator('.search-field input').fill('不存在的应用zzz')
await p.waitForTimeout(500)
check('无匹配显示空状态', await p.locator('.empty').isVisible().catch(() => false))

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)