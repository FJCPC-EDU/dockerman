// 第 5 页:定时任务 —— 新建/编辑/启停/立即执行/删除
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

// 清空历史任务
for (const t of await (await fetch(BASE + '/api/tasks')).json()) {
  await fetch(`${BASE}/api/tasks/${t.id}`, { method: 'DELETE' })
}

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

console.log('\n[5/12] 定时任务')
await p.goto(BASE + '/scheduled-tasks', { waitUntil: 'networkidle' })
await p.waitForTimeout(800)

check('空状态提示', /暂无定时任务/.test(await p.locator('.page').innerText()))

// 新建
await p.getByRole('button', { name: /新建任务/ }).click()
await p.waitForTimeout(400)
check('新建弹窗打开', await p.locator('.modal').isVisible())
await p.locator('.modal input').first().fill('e2e-定时重启')
// 选择目标容器
const 目标 = p.locator('.modal select').nth(2)
const 选项 = await 目标.locator('option').count()
check('容器下拉有选项', 选项 > 1, String(选项))
await 目标.selectOption({ index: 1 })
await p.waitForTimeout(200)
// cron
await p.locator('.modal input').nth(1).fill('*/5 * * * *')
await p.waitForTimeout(300)
check('表达式提示实时显示', /每 5 分钟/.test(await p.locator('.modal').innerText()))
await p.getByRole('button', { name: '保存' }).click()
await p.waitForTimeout(1200)

const 任务 = await (await fetch(BASE + '/api/tasks')).json()
check('任务已创建', 任务.length === 1, String(任务.length))
check('创建时未误记执行时间', !任务[0]?.lastRun, String(任务[0]?.lastRun))
check('下次执行时间已算出', !!任务[0]?.nextRun, String(任务[0]?.nextRun))

// 立即执行
await p.locator('button[title="立即执行"]').first().click()
await p.waitForTimeout(2000)
const 执行后 = await (await fetch(BASE + '/api/tasks')).json()
check('立即执行写入结果', 执行后[0]?.lastStatus === '成功', JSON.stringify(执行后[0]?.lastStatus))

// 停用(受控组件需等服务端返回,故用 click 再断言接口)
await p.locator('table.data tbody input[type=checkbox]').first().click()
await p.waitForTimeout(1000)
const 停用后 = await (await fetch(BASE + '/api/tasks')).json()
check('停用后不再排期', 停用后[0]?.enabled === false && !停用后[0]?.nextRun,
  `enabled=${停用后[0]?.enabled} next=${停用后[0]?.nextRun}`)

// 编辑
await p.locator('button[title="编辑"]').first().click()
await p.waitForTimeout(400)
await p.locator('.modal input').first().fill('e2e-改名了')
await p.getByRole('button', { name: '保存' }).click()
await p.waitForTimeout(1000)
const 改后 = await (await fetch(BASE + '/api/tasks')).json()
check('编辑生效', 改后[0]?.name === 'e2e-改名了', 改后[0]?.name)

// 非法 cron 应被拒
const bad = await fetch(BASE + '/api/tasks', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'bad', kind: 'container', target: 'x', action: 'start', schedule: '99 * * * *' }),
})
check('非法 cron 返回 400', bad.status === 400, String(bad.status))

// 删除
await p.locator('button[title="删除"]').first().click()
await p.waitForTimeout(1000)
const 删后 = await (await fetch(BASE + '/api/tasks')).json()
check('删除后清空', 删后.length === 0, String(删后.length))

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)