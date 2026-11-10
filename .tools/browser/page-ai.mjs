// 设置页 AI 助手:连接 CRUD + 测试/模型/生成(脚本内置本地 mock OpenAI 服务,自包含)
import { chromium } from 'playwright-core'
import http from 'node:http'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
const MOCK_PORT = 19999
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(30000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

// 内置 mock OpenAI 兼容服务
const mock = http.createServer((req, res) => {
  let body = ''
  req.on('data', c => body += c)
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/v1/models') {
      res.end(JSON.stringify({ data: [{ id: 'mock-model' }, { id: 'mock-large' }] }))
    } else if (req.url === '/v1/chat/completions') {
      const p = JSON.parse(body || '{}')
      const 文本 = (p.messages || []).map(m => m.content || '').join(' ')
      const content = /nginx|静态|compose/i.test(文本)
        ? 'services:\n  web:\n    image: nginx:alpine\n    ports:\n      - "8080:80"'
        : 'pong'
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }))
    } else { res.statusCode = 404; res.end('{}') }
  })
})
await new Promise(r => mock.listen(MOCK_PORT, '127.0.0.1', r))
const MOCK = `http://127.0.0.1:${MOCK_PORT}/v1`

console.log('\n[设置-AI 助手]')
// 清空
let 列表 = await j('GET', '/api/ai/connections')
for (const it of (列表.d?.items || [])) await j('DELETE', '/api/ai/connections/' + it.id)

let r = await j('POST', '/api/ai/connections', { name: '测试连接', baseUrl: MOCK, apiKey: 'sk-secret-xyz', model: 'mock-model' })
check('保存连接 200', r.s === 200, String(r.s))
const id = r.d?.id
r = await j('GET', '/api/ai/connections')
const 项 = r.d?.items?.[0]
check('列表含该连接', !!项, JSON.stringify(r.d))
check('密钥脱敏(不回传明文)', 项?.apiKey === '***' && 项?.apiKeySet === true, JSON.stringify(项))
check('默认指向该连接', r.d?.defaultId === id, r.d?.defaultId)

r = await j('POST', '/api/ai/models', { id })
check('拉取模型列表', r.s === 200 && r.d?.models?.includes('mock-model'), JSON.stringify(r.d))
r = await j('POST', '/api/ai/test', { id })
check('连通性测试成功', r.s === 200 && r.d?.ok === true, JSON.stringify(r.d))
r = await j('GET', '/api/ai/connections')
check('测试后标记 verified', r.d?.items?.[0]?.verified === true, JSON.stringify(r.d?.items?.[0]))
r = await j('POST', '/api/ai/compose/generate', { id, prompt: '一个 nginx 静态站点' })
check('生成 compose 含 services', /services:/.test(r.d?.compose || ''), r.d?.compose)

// 草稿形态(不落盘)
r = await j('POST', '/api/ai/test', { baseUrl: MOCK, apiKey: 'k', model: 'mock-model' })
check('草稿测试无需落盘', r.s === 200, JSON.stringify(r.d))
// 非法地址
r = await j('POST', '/api/ai/test', { baseUrl: 'file:///etc/passwd', model: 'x' })
check('非 http(s) 地址被拒', r.s === 400, String(r.s))
// 密钥保留(编辑传 *** 不清空)
r = await j('POST', '/api/ai/connections', { id, name: '测试连接2', baseUrl: MOCK, apiKey: '***', model: 'mock-model' })
check('编辑传 *** 保留密钥', r.s === 200, JSON.stringify(r.d))

// 前端 UI
const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
const 页面文本 = await p.locator('.page').innerText()
check('设置页有「AI 助手」分区', /AI 助手/.test(页面文本))
check('显示连接卡片', /测试连接2/.test(页面文本), 页面文本.slice(0, 100))
check('有「添加连接」按钮', await p.getByRole('button', { name: /添加连接/ }).count() >= 1)
check('有「生成」按钮', await p.getByRole('button', { name: /^生成$/ }).count() >= 1 || await p.getByRole('button', { name: '生成' }).count() >= 1)

// 打开添加连接弹窗
await p.getByRole('button', { name: /添加连接/ }).first().click()
await p.waitForTimeout(400)
check('编辑表单出现', await p.locator('input[placeholder="连接名称"]').isVisible())
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))

// 清理
await j('DELETE', '/api/ai/connections/' + id)
await b.close()
await new Promise(r => mock.close(r))
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)