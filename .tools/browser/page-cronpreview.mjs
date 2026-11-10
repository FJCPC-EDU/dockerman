// 定时任务 cron 预览:后端真算下次执行时间 + 编辑弹窗展示
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (p) => fetch(B + p, { signal: AbortSignal.timeout(30000) }).then(r => r.json())

console.log('\n[定时任务-cron预览]')
let r = await j('/api/tasks/cron-preview?expr=' + encodeURIComponent('0 4 * * *'))
check('有效表达式 valid=true', r.valid === true, JSON.stringify(r))
check('返回 5 次执行时间', r.next?.length === 5, String(r.next?.length))
check('时间递增', r.next?.every((t, i, a) => i === 0 || new Date(t) > new Date(a[i - 1])), JSON.stringify(r.next))
check('返回可读描述', /每天/.test(r.describe || ''), r.describe)
r = await j('/api/tasks/cron-preview?expr=' + encodeURIComponent('*/15 * * * *'))
check('*/15 描述正确', /15/.test(r.describe || ''), r.describe)
r = await j('/api/tasks/cron-preview?expr=' + encodeURIComponent('@daily'))
check('@daily 可用', r.valid === true, JSON.stringify(r))
r = await j('/api/tasks/cron-preview?expr=' + encodeURIComponent('99 * * * *'))
check('非法表达式 valid=false', r.valid === false, JSON.stringify(r))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/scheduled-tasks', { waitUntil: 'networkidle' })
await p.waitForTimeout(1000)
await p.getByRole('button', { name: /新建任务/ }).click()
await p.waitForTimeout(500)
const modal = p.locator('.modal')
const cron输入 = modal.locator('input[placeholder*="分 时 日 月 周"]')
await cron输入.fill('0 4 * * *')
await p.waitForTimeout(1200)
const 文本 = await modal.innerText()
check('弹窗显示下次执行时间', /接下来 5 次|执行时间/.test(文本) || /\d{4}\/\d+\/\d+/.test(文本), 文本.slice(-160))
check('弹窗显示描述', /每天/.test(文本), 文本.slice(-120))
// 非法表达式
await cron输入.fill('99 * * * *')
await p.waitForTimeout(1000)
check('非法表达式显示错误', /表达式无效|超出范围/.test(await modal.innerText()))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)