// 教程页:默认源/自定义源/恢复默认
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(90000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

console.log('\n[教程源]')
await j('PUT', '/api/tutorials/source', { url: '' })
let t = await j('GET', '/api/tutorials')
check('未配置时回退内置默认源', (t.d?.source || '').includes('ruanyifeng'), t.d?.source)
check('默认源能拉到文章', t.d?.count > 0, String(t.d?.count))

await j('PUT', '/api/tutorials/source', { url: 'https://example.com/custom.xml' })
t = await j('GET', '/api/tutorials')
check('自定义源生效', t.d?.source === 'https://example.com/custom.xml', t.d?.source)

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/tutorials', { waitUntil: 'networkidle' })
await p.waitForTimeout(1000)
check('自定义源时显示「恢复默认」', await p.getByRole('button', { name: /恢复默认/ }).isVisible())
await p.getByRole('button', { name: /恢复默认/ }).click()
await p.waitForTimeout(1200)
t = await j('GET', '/api/tutorials')
check('点「恢复默认」回到内置源', (t.d?.source || '').includes('ruanyifeng'), t.d?.source)
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)