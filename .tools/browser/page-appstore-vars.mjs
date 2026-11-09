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

console.log('\n[3/12] 应用商店 - 变量表单')
await p.goto(BASE + '/appstore', { waitUntil: 'networkidle' })
await p.waitForSelector('.app-card', { timeout: 30000 })
await p.waitForTimeout(500)

// 接口层
const v = await (await fetch(BASE + '/api/appstore/apps/nginx/vars')).json()
check('变量接口返回基础/高级分组', Array.isArray(v.basic) && Array.isArray(v.advanced),
  `basic=${v.basic?.length} advanced=${v.advanced?.length}`)
check('nginx 有端口变量', (v.basic || []).some(x => x.type === 'port'), JSON.stringify(v.basic?.[0]))
const r = await (await fetch(BASE + '/api/appstore/render', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ compose: v.compose, dotenv: v.dotenv, vars: [...v.basic, ...v.advanced], values: { '8080': '18080' } }),
})).json()
check('渲染接口替换端口', r.compose.includes('18080') && !r.compose.includes('"8080:80"'), r.compose.slice(0, 100))

// UI
await p.locator('.app-card', { hasText: 'nginx' }).first().locator('.app-deploy').click()
await p.waitForTimeout(2500)
const 输入数 = await p.locator('.modal .form-field input').count()
check('部署弹窗出现变量表单', 输入数 >= 1, String(输入数))
const 项目名 = await p.locator('.modal input[placeholder="文件夹名"]').inputValue().catch(() => '')
check('项目名自动填模板名', 项目名 === 'nginx', 项目名)
const before = await p.locator('.modal textarea').inputValue()
check('compose 已载入', before.includes('services'), before.slice(0, 40))

// 改端口 → compose 实时渲染
const 第一 = p.locator('.modal .form-field input').first()
const 原值 = await 第一.inputValue()
await 第一.fill('18080')
await p.waitForTimeout(1500)
const after = await p.locator('.modal textarea').inputValue()
check('改变量后 compose 实时更新', after !== before && after.includes('18080'),
  `${原值} -> ${after.slice(0, 60).replace(/\n/g, ' ')}`)

// 高级配置
const 高级 = await p.getByRole('button', { name: /高级配置/ }).isVisible().catch(() => false)
check('有高级配置折叠', 高级, String(高级))

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)