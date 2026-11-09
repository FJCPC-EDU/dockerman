// 第 5 页:定时任务 —— 5 种类型、批量操作、执行历史、cron 预览
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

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
await p.waitForTimeout(1000)

check('空状态提示', /暂无定时任务/.test(await p.locator('.page').innerText()))

// 新建 build_cache_prune(不需要目标)
await p.getByRole('button', { name: /新建任务/ }).click()
await p.waitForTimeout(400)
await p.locator('.modal input').first().fill('e2e-清理缓存')
await p.waitForTimeout(200)
const 类型选项 = await p.locator('.modal select').first().locator('option').count()
check('下拉有 5 种任务类型', 类型选项 === 5, String(类型选项))
check('默认选中清理构建缓存', (await p.locator('.modal select').first().inputValue()) === 'build_cache_prune')
await p.waitForTimeout(300)
check('cron 预览实时显示', /每天 00:00/.test(await p.locator('.modal').innerText()))

// 换预设
await p.locator('.modal .chip', { hasText: '每小时' }).click()
await p.waitForTimeout(300)
const cron输入 = p.locator('.modal input[placeholder*="分 时 日 月 周"]')
check('预设切换生效', (await cron输入.inputValue()) === '@hourly', await cron输入.inputValue())

await p.getByRole('button', { name: '保存' }).click()
await p.waitForTimeout(1200)
let l = await (await fetch(BASE + '/api/tasks')).json()
check('任务已创建', l.length === 1, String(l.length))
check('任务类型正确', l[0]?.taskType === 'build_cache_prune', l[0]?.taskType)
check('类型中文标签返回', l[0]?.taskTypeLabel === '清理构建缓存', l[0]?.taskTypeLabel)

// 立即执行
await p.locator('button[title="立即运行一次"]').first().click()
await p.waitForTimeout(1500)
const h = await (await fetch(BASE + '/api/tasks/' + l[0].id + '/history')).json()
check('执行历史写入', h.length > 0 && h[0].manual === true, JSON.stringify(h[0]).slice(0, 100))
check('执行历史 ID 非 0', h[0]?.id > 0, String(h[0]?.id))

// 页面上看历史
await p.locator('button[title="执行历史"]').first().click()
await p.waitForTimeout(800)
check('历史弹窗显示记录', /手动/.test(await p.locator('.modal').innerText()))
await p.locator('.modal-foot button', { hasText: '关闭' }).click()
await p.waitForTimeout(300)

// 批量:再建两个任务
for (const name of ['e2e-任务B', 'e2e-任务C']) {
  await p.getByRole('button', { name: /新建任务/ }).click()
  await p.waitForTimeout(300)
  await p.locator('.modal input').first().fill(name)
  await p.getByRole('button', { name: '保存' }).click()
  await p.waitForTimeout(900)
}
l = await (await fetch(BASE + '/api/tasks')).json()
check('共 3 个任务', l.length === 3, String(l.length))

// 全选 + 批量停用
await p.locator('thead input[type=checkbox]').check()
await p.waitForTimeout(400)
check('显示已选数量', /已选 3 项/.test(await p.locator('.toolbar').nth(1).innerText().catch(() => '')))
await p.getByRole('button', { name: '批量停用' }).click()
await p.waitForTimeout(1200)
l = await (await fetch(BASE + '/api/tasks')).json()
check('批量停用生效', l.every(t => !t.enabled), JSON.stringify(l.map(t => t.enabled)))

// 编辑
await p.locator('button[title="编辑"]').first().click()
await p.waitForTimeout(400)
await p.locator('.modal input').first().fill('e2e-改名了')
await p.getByRole('button', { name: '保存' }).click()
await p.waitForTimeout(1000)
l = await (await fetch(BASE + '/api/tasks')).json()
check('编辑生效', l.some(t => t.name === 'e2e-改名了'), JSON.stringify(l.map(t => t.name)))

// 非法 cron
const bad = await fetch(BASE + '/api/tasks', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'bad', taskType: 'build_cache_prune', schedule: '99 * * * *' }),
})
check('非法 cron 返回 400', bad.status === 400, String(bad.status))

// 清理
for (const t of l) await fetch(BASE + '/api/tasks/' + t.id, { method: 'DELETE' })
check('清理后为空', (await (await fetch(BASE + '/api/tasks')).json()).length === 0)

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)