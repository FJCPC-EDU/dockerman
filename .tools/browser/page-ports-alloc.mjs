// 端口分配/预留/释放:接口 + 页面按钮
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(30000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

console.log('\n[端口-分配预留]')
await j('POST', '/api/ports/release', { reservedBy: 'e2e-alloc' })
let r = await j('POST', '/api/ports/allocate', { count: 3, proto: 'tcp', reservedBy: 'e2e-alloc', note: '测试' })
check('分配返回 200', r.s === 200, String(r.s))
check('返回连续端口', Array.isArray(r.d?.ports) && r.d.ports.length === 3, JSON.stringify(r.d?.ports))
const 连续 = r.d?.ports?.every((p, i, a) => i === 0 || p === a[i - 1] + 1)
check('端口号连续', 连续, JSON.stringify(r.d?.ports))
check('避开特权端口(<1024)', r.d?.ports?.[0] >= 1024, String(r.d?.ports?.[0]))

r = await j('GET', '/api/ports')
check('列表含预留条目', r.d?.reserved?.some(x => x.reservedBy === 'e2e-alloc'), JSON.stringify(r.d?.reserved))
check('TCP 含 Reserved 来源', r.d?.tcp?.some(x => x.source === 'Reserved'))

// 第二次分配应避开已预留
const r2 = await j('POST', '/api/ports/allocate', { count: 2, proto: 'tcp', reservedBy: 'e2e-alloc2' })
const 第一次端口 = r.d?.ports || []
const 重叠 = r2.d?.ports?.some(p => 第一次端口.includes(p))
check('再次分配避开已预留', !重叠, JSON.stringify(r2.d?.ports))
await j('POST', '/api/ports/release', { reservedBy: 'e2e-alloc2' })

// 释放
r = await j('POST', '/api/ports/release', { reservedBy: 'e2e-alloc' })
check('按归属释放', r.s === 200 && /释放/.test(r.d?.message || ''), JSON.stringify(r.d))
r = await j('GET', '/api/ports')
check('释放后无该归属预留', !r.d?.reserved?.some(x => x.reservedBy === 'e2e-alloc'))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/ports', { waitUntil: 'networkidle' })
await p.waitForTimeout(1000)
check('有「分配端口」按钮', await p.getByRole('button', { name: /分配端口/ }).isVisible())
await p.getByRole('button', { name: /分配端口/ }).click()
await p.waitForTimeout(400)
check('分配弹窗打开', await p.locator('.modal').isVisible())
await p.locator('.modal button', { hasText: '取消' }).click().catch(() => {})
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)