// 第 6 页:编排 —— Git 导入/同步/来源记录
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(180000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

await j('DELETE', '/api/projects/e2e-gitsync')
console.log('\n[6/12] 编排 Git 同步')
const 导入 = await j('POST', '/api/projects/import', { url: 'https://github.com/louislam/dockge.git', name: 'e2e-gitsync' })
check('Git 导入成功', 导入.s === 201, String(导入.s))
const 来源 = await j('GET', '/api/projects/e2e-gitsync/git-source')
check('来源被记录', 来源.d?.hasSource === true, JSON.stringify(来源.d))
check('来源 URL 正确', (来源.d?.url || '').includes('dockge'), 来源.d?.url)
const 同步 = await j('POST', '/api/projects/e2e-gitsync/sync-git')
check('同步接口可用', 同步.s === 200, JSON.stringify(同步.d).slice(0, 100))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/compose', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)
await p.locator('table.data tbody tr', { hasText: 'e2e-gitsync' }).first().click()
await p.waitForTimeout(1000)
const 详情 = await p.locator('.detail').innerText().catch(() => '')
check('有 Git 来源的项目显示「Git 同步」按钮', /Git 同步/.test(详情), 详情.slice(0, 100))

await j('DELETE', '/api/projects/e2e-gitsync')
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)