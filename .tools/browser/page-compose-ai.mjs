// 编排页 AI 生成与模板:快速模板填充 + AI 生成填充(内置 mock OpenAI 服务)
import { chromium } from 'playwright-core'
import http from 'node:http'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
const MOCK_PORT = 19998
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(30000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

const mock = http.createServer((req, res) => {
  let body = ''
  req.on('data', c => body += c)
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/v1/chat/completions') {
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'services:\n  generated:\n    image: alpine:latest\n    restart: unless-stopped' } }] }))
    } else { res.statusCode = 404; res.end('{}') }
  })
})
await new Promise(r => mock.listen(MOCK_PORT, '127.0.0.1', r))
const MOCK = `http://127.0.0.1:${MOCK_PORT}/v1`

console.log('\n[编排-AI 生成与模板]')
// 配置一条指向 mock 的 AI 连接(默认连接)
let r = await j('POST', '/api/ai/connections', { name: 'mock', baseUrl: MOCK, apiKey: 'k', model: 'mock-model' })
const aiID = r.d?.id

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/compose', { waitUntil: 'networkidle' })
await p.waitForSelector('.data tbody tr, table tbody tr', { timeout: 30000 })
await p.locator('table.data tbody tr').first().click()
await p.waitForTimeout(600)

// 进入编辑态
const 编辑按钮 = p.locator('.detail button', { hasText: '编辑' }).first()
if (await 编辑按钮.count()) {
  await 编辑按钮.click()
  await p.waitForTimeout(500)
}
const AI按钮 = p.getByRole('button', { name: /AI 生成 \/ 模板/ })
check('编辑态有「AI 生成 / 模板」按钮', await AI按钮.count() >= 1)
if (await AI按钮.count()) {
  await AI按钮.first().click()
  await p.waitForTimeout(400)
  const 弹窗 = p.locator('.modal', { hasText: 'AI 生成与模板' })
  check('AI 对话框打开', await 弹窗.isVisible())
  check('含 4 个快速模板', await 弹窗.getByRole('button', { name: /Nginx|MySQL|Redis|WordPress/ }).count() >= 4,
    String(await 弹窗.getByRole('button', { name: /Nginx|MySQL|Redis|WordPress/ }).count()))
  // 点 Nginx 模板 → 填充编辑框
  await 弹窗.getByRole('button', { name: 'Nginx' }).click()
  await p.waitForTimeout(500)
  const 编辑框值 = await p.locator('textarea.compose-input').inputValue().catch(() => '')
  check('快速模板填充编辑框', /nginx:alpine/.test(编辑框值), 编辑框值.slice(0, 80))
  // 再次打开,用 AI 生成填充
  await AI按钮.first().click()
  await p.waitForTimeout(400)
  const 弹窗2 = p.locator('.modal', { hasText: 'AI 生成与模板' })
  await 弹窗2.getByRole('button', { name: /生成并填充/ }).click()
  await p.waitForTimeout(1200)
  const 生成值 = await p.locator('textarea.compose-input').inputValue().catch(() => '')
  check('AI 生成填充编辑框', /generated:|alpine:latest/.test(生成值), 生成值.slice(0, 90))
}
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))

if (aiID) await j('DELETE', '/api/ai/connections/' + aiID)
await b.close()
await new Promise(r => mock.close(r))
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)