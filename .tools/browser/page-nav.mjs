// 第 2 页:导航页 —— 添加/编辑/删除/打开/自动发现
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

// 清理历史测试数据
const 现有 = await (await fetch(BASE + '/api/navigation')).json()
for (const it of 现有) {
  if (!it.auto && /^e2e-/.test(it.title)) await fetch(`${BASE}/api/navigation/${it.id}`, { method: 'DELETE' })
}

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
// 拦截 window.open,避免真的弹窗
await p.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null } })

console.log('\n[2/12] 导航页')
await p.goto(BASE + '/navigation', { waitUntil: 'networkidle' })
await p.waitForTimeout(600)

const 初始 = (await (await fetch(BASE + '/api/navigation')).json()).length

// 添加
await p.getByRole('button', { name: /添加应用/ }).click()
await p.waitForTimeout(300)
await p.locator('.modal input').nth(0).fill('e2e-app')
await p.locator('.modal input').nth(1).fill('http://127.0.0.1:9999')
await p.locator('.modal').getByRole('button', { name: '添加' }).click()
await p.waitForTimeout(800)
const 加后 = await (await fetch(BASE + '/api/navigation')).json()
check('添加后条目 +1', 加后.length === 初始 + 1, `${初始} -> ${加后.length}`)
const 新条目 = 加后.find(x => x.title === 'e2e-app')
check('新条目带内网地址', 新条目?.lanUrl === 'http://127.0.0.1:9999', JSON.stringify(新条目))

// 打开链接
await p.waitForTimeout(300)
const 卡片 = p.locator('.nav-app', { hasText: 'e2e-app' }).first()
await 卡片.locator('.nav-app-link').click()
await p.waitForTimeout(300)
const 打开 = await p.evaluate(() => window.__opened)
check('点击打开调用了浏览器', 打开.some(u => u.includes('9999')), JSON.stringify(打开))

// 编辑
await 卡片.locator('button[title="编辑"]').click()
await p.waitForTimeout(400)
await p.locator('.modal input').nth(0).fill('e2e-app-renamed')
await p.locator('.modal').getByRole('button', { name: '保存' }).click()
await p.waitForTimeout(800)
const 改后 = await (await fetch(BASE + '/api/navigation')).json()
check('编辑后名称已更新', 改后.some(x => x.title === 'e2e-app-renamed'), JSON.stringify(改后.map(x => x.title)))

// 删除
const 目标 = 改后.find(x => x.title === 'e2e-app-renamed')
await p.locator('.nav-app', { hasText: 'e2e-app-renamed' }).first().locator('button[title="删除"]').click()
await p.waitForTimeout(800)
const 删后 = await (await fetch(BASE + '/api/navigation')).json()
check('删除后条目消失', !删后.some(x => x.title === 'e2e-app-renamed'), JSON.stringify(删后.map(x => x.title)))

// 自动发现:容器端口应出现 AUTO 条目
const 容器 = await (await fetch(BASE + '/api/containers')).json()
const 有端口 = 容器.some(c => (c.Ports ?? []).some(x => x.PublicPort > 0))
if (有端口) {
  const 自动 = await p.locator('.nav-app .chip', { hasText: 'AUTO' }).count()
  check('运行中容器的端口自动出现在导航页', 自动 > 0, String(自动))
} else {
  check('运行中容器的端口自动出现在导航页', true, '(当前无带端口容器,跳过)')
}

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)