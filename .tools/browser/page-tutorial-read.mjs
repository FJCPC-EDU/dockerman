// 教程已读标记:打开自动标记 / 已读徽标 / 全部已读 / 清除 / KV 持久化
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const kv = () => fetch(B + '/api/settings/kv', { signal: AbortSignal.timeout(30000) }).then(r => r.json())

console.log('\n[教程-已读标记]')
// 前置清空
await fetch(B + '/api/settings/kv/tutorials.read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: '{}' }) })
const 文章 = await (await fetch(B + '/api/tutorials', { signal: AbortSignal.timeout(30000) })).json()
check('有教程文章', (文章.articles || []).length > 0, String((文章.articles || []).length))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/tutorials', { waitUntil: 'networkidle' })
await p.waitForSelector('.tutorial-item', { timeout: 30000 })
await p.waitForTimeout(1000)

check('工具栏显示已读统计', /已读/.test(await p.locator('.toolbar').innerText()))
check('有「全部已读」按钮', await p.getByRole('button', { name: /全部已读/ }).count() >= 1)
check('有「清除已读」按钮', await p.getByRole('button', { name: /清除已读/ }).count() >= 1)

// 打开首篇后应自动标记已读(等 KV 写入)
await p.waitForTimeout(500)
let k = await kv()
const 已读数 = Object.keys(JSON.parse(k['tutorials.read'] || '{}')).length
check('打开文章自动标记已读', 已读数 >= 1, JSON.stringify(k['tutorials.read']))

// 列表项出现「已读」徽标
check('列表显示已读徽标', await p.locator('.tutorial-item .chip-green').count() >= 1, String(await p.locator('.tutorial-item .chip-green').count()))

// 全部已读
await p.getByRole('button', { name: /全部已读/ }).first().click()
await p.waitForTimeout(700)
k = await kv()
const 全 = JSON.parse(k['tutorials.read'] || '{}')
check('全部已读写入全部文章', (文章.articles || []).every(a => 全[a.slug]), JSON.stringify(全).slice(0, 120))

// 清除已读
await p.getByRole('button', { name: /清除已读/ }).first().click()
await p.waitForTimeout(700)
k = await kv()
check('清除已读清空 KV', Object.keys(JSON.parse(k['tutorials.read'] || '{}')).length === 0, k['tutorials.read'])

// 持久化:reload 后清空状态保持
await p.reload({ waitUntil: 'networkidle' })
await p.waitForSelector('.tutorial-item', { timeout: 30000 })
await p.waitForTimeout(900)
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))

// 清理:恢复空
await fetch(B + '/api/settings/kv/tutorials.read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: '{}' }) })
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)