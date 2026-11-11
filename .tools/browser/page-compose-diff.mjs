// 编排变更预览:diff 接口 + 保存前弹窗 + 确认保存
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const diff = (before, after) => fetch(B + '/api/compose/diff', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ before, after }), signal: AbortSignal.timeout(30000),
}).then(r => r.json())

console.log('\n[编排-配置变更预览]')
let d = await diff('services:\n  web:\n    image: nginx:1.0', 'services:\n  web:\n    image: nginx:2.0')
check('修改有变更', d.hasChanges === true && d.added === 1 && d.removed === 1, JSON.stringify(d.summary))
check('返回行级明细', d.lines?.some(l => l.kind === 'added') && d.lines?.some(l => l.kind === 'removed'), JSON.stringify(d.lines?.map(l => l.kind)))
check('返回汇总', d.summary?.total === 2, JSON.stringify(d.summary))
d = await diff('a\nb', 'a\nb')
check('无变更识别', d.hasChanges === false && d.summary?.total === 0, JSON.stringify(d.summary))
d = await diff('', 'services:\n  web:\n    image: nginx')
check('全新增不误报删除', d.hasChanges === true && d.removed === 0, JSON.stringify(d.summary))
d = await diff('a\nb', '')
check('全删除', d.hasChanges === true && d.added === 0 && d.removed === 2, JSON.stringify(d.summary))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/compose', { waitUntil: 'networkidle' })
await p.waitForSelector('table.data tbody tr', { timeout: 30000 })
await p.locator('table.data tbody tr').first().click()
await p.waitForTimeout(600)

// 进入编辑态
const 编辑按钮 = p.locator('.detail button', { hasText: '编辑' }).first()
if (await 编辑按钮.count()) {
  await 编辑按钮.click()
  await p.waitForTimeout(500)
}
const 编辑框 = p.locator('textarea.compose-input')
check('编辑框可见', await 编辑框.count() >= 1)
if (await 编辑框.count()) {
  const 原值 = await 编辑框.inputValue()
  // 追加一行制造变更
  await 编辑框.fill(原值 + '\n# e2e-change-' + Date.now())
  const 保存按钮 = p.locator('.detail button', { hasText: /保存/ }).first()
  await 保存按钮.click()
  await p.waitForTimeout(800)
  const 弹窗 = p.locator('.modal[aria-label="配置变更预览"]')
  check('保存弹出变更预览', await 弹窗.count() >= 1 || /配置变更预览/.test(await p.locator('.page').innerText()))
  if (await 弹窗.count()) {
    const 文本 = await 弹窗.innerText()
    check('预览显示变更数量', /项变更|未发生变化/.test(文本), 文本.slice(0, 120))
    check('预览有 diff 行', await 弹窗.locator('.compose-diff > div').count() >= 1, String(await 弹窗.locator('.compose-diff > div').count()))
    // 点「返回编辑」取消,不实际写入(避免污染项目文件)
    const 返回 = 弹窗.getByRole('button', { name: /返回编辑/ })
    if (await 返回.count()) await 返回.click()
  }
}
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)