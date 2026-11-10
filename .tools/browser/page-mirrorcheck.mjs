// 镜像源测速:接口校验 + 维护弹窗测速按钮
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(30000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

console.log('\n[镜像源测速]')
let r = await j('POST', '/api/images/mirrors/check', { url: 'https://docker.m.daocloud.io' })
check('公网源测速返回 200', r.s === 200, String(r.s))
check('返回状态与延迟', typeof r.d?.latencyMs === 'number' && !!r.d?.status, JSON.stringify(r.d).slice(0, 120))
check('返回 HTTP 状态码', typeof r.d?.httpStatus === 'number', String(r.d?.httpStatus))
r = await j('POST', '/api/images/mirrors/check', { url: 'http://127.0.0.1:8080' })
check('非 HTTPS 被拒', r.s === 400, String(r.s))
r = await j('POST', '/api/images/mirrors/check', { url: 'https://localhost' })
check('本地地址被拒', r.s === 400, String(r.s))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/', { waitUntil: 'networkidle' })
await p.waitForTimeout(900)
await p.getByRole('button', { name: /镜像拉取维护/ }).click()
await p.waitForTimeout(700)
check('维护弹窗打开', await p.locator('.modal').isVisible())
const 测速按钮 = await p.locator('.modal button[title="测速"]').count()
check('生效镜像源有测速按钮', 测速按钮 >= 1, String(测速按钮))
if (测速按钮) {
  await p.locator('.modal button[title="测速"]').first().click()
  await p.waitForTimeout(2500)
  const t = await p.locator('.modal').innerText()
  check('测速显示结果', /ms|检测中|可用|不可达/.test(t), t.slice(0, 100))
}
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)