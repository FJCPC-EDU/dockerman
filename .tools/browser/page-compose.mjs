// 第 6 页:Compose —— 备注、配置历史、项目日志、Git 导入
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

const 项目名 = 'e2e-compose'
await fetch(`${BASE}/api/projects/${项目名}`, { method: 'DELETE' }).catch(() => {})
await fetch(`${BASE}/api/projects`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 项目名, compose: 'services:\n  web:\n    image: nginx\n    ports:\n      - "18080:80"\n' }),
})

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

console.log('\n[6/12] Compose')
await p.goto(BASE + '/compose', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)

// 选中测试项目
await p.locator('table.data tbody tr', { hasText: 项目名 }).first().click()
await p.waitForTimeout(800)
check('详情面板显示项目', /e2e-compose/.test(await p.locator('.detail').innerText()))

// 编辑备注
await p.locator('.detail button', { hasText: '编辑备注' }).click()
await p.waitForTimeout(400)
await p.locator('.modal textarea').fill('e2e 备注内容')
await p.locator('.modal').getByRole('button', { name: '保存' }).click()
await p.waitForTimeout(1200)
const 备注 = await (await fetch(`${BASE}/api/projects/${项目名}/remark`)).json()
check('备注已保存到后端', 备注.remark === 'e2e 备注内容', JSON.stringify(备注))
const 备注列 = await p.locator('table.data tbody tr', { hasText: 项目名 }).first().innerText()
check('表格备注列显示', /e2e 备注内容/.test(备注列), 备注列.replace(/\s+/g, ' ').slice(0, 60))

// 配置历史:先保存两次 compose
for (const n of [1, 2]) {
  await fetch(`${BASE}/api/projects/${项目名}/compose`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ compose: `services:\n  web:\n    image: nginx\n    ports:\n      - "1808${n}:80"\n` }),
  })
}
await p.reload({ waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
await p.locator('table.data tbody tr', { hasText: 项目名 }).first().click()
await p.waitForTimeout(600)
await p.locator('.detail button', { hasText: '配置历史' }).click()
await p.waitForTimeout(1200)
const 历史行 = await p.locator('.history-row').count()
check('配置历史列出多个版本', 历史行 >= 2, String(历史行))

// 查看某版本
await p.locator('.history-row button', { hasText: '查看' }).first().click()
await p.waitForTimeout(800)
check('可以预览历史版本', /services:/.test(await p.locator('.modal pre').innerText().catch(() => '')))

// 恢复:应把 compose 内容改回该版本(内容相同的快照会去重,所以不校验数量)
const 恢复前 = (await (await fetch(`${BASE}/api/projects/${项目名}/compose`)).json()).compose
await p.locator('.history-row button', { hasText: '恢复' }).last().click()   // 最新版=当前内容,恢复它不会有变化,所以恢复最旧的一版
await p.waitForTimeout(1800)
const 恢复后 = (await (await fetch(`${BASE}/api/projects/${项目名}/compose`)).json()).compose
check('恢复改变了 compose 内容', 恢复后 !== 恢复前, `${恢复前.length}B -> ${恢复后.length}B`)
check('恢复后内容是合法 compose', /services:/.test(恢复后), 恢复后.slice(0, 40))
await p.locator('.modal-foot button', { hasText: '关闭' }).click().catch(() => {})
await p.waitForTimeout(300)

// 项目日志
await p.locator('.detail button', { hasText: '项目日志' }).click()
await p.waitForTimeout(2000)
const 日志框 = await p.locator('.modal pre').innerText().catch(() => '')
check('项目日志弹窗有内容', 日志框.length > 0, 日志框.slice(0, 60))
await p.locator('.modal-foot button', { hasText: '关闭' }).click()
await p.waitForTimeout(300)

// Git 导入
await p.getByRole('button', { name: /Git 导入/ }).click()
await p.waitForTimeout(400)
check('Git 导入弹窗打开', await p.locator('.modal').isVisible())
await p.locator('.modal input').nth(0).fill('https://github.com/louislam/dockge.git')
await p.locator('.modal input').nth(2).fill('e2e-git')
await p.locator('.modal').getByRole('button', { name: /克隆并导入/ }).click()
await p.waitForTimeout(25000)
const 项目 = await (await fetch(`${BASE}/api/projects`)).json()
check('Git 导入后项目出现', 项目.some(x => x.name === 'e2e-git'), JSON.stringify(项目.map(x => x.name)))
await fetch(`${BASE}/api/projects/e2e-git`, { method: 'DELETE' }).catch(() => {})

// 清理
await fetch(`${BASE}/api/projects/${项目名}`, { method: 'DELETE' }).catch(() => {})

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)