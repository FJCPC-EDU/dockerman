// 应用商店源健康状态:接口 + 真实状态渲染 + 点击重测
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p) => fetch(B + p, { method: m, signal: AbortSignal.timeout(120000) }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

console.log('\n[应用商店-源健康状态]')
let r = await j('GET', '/api/appstore/source-status')
check('状态接口 200', r.s === 200, String(r.s))
check('返回 connected 字段', typeof r.d?.connected === 'boolean', JSON.stringify(r.d))
check('返回 status/summary', !!r.d?.status && !!r.d?.summary, JSON.stringify(r.d?.status))
check('返回候选源数', typeof r.d?.candidateCount === 'number' && r.d.candidateCount > 0, String(r.d?.candidateCount))

// 重测:真实拉取模板
r = await j('POST', '/api/appstore/source-retest')
check('重测接口成功', r.s === 200 && r.d?.ok === true, String(r.s) + ' ' + JSON.stringify(r.d).slice(0, 120))
check('重测返回真实模板数', r.d?.appCount > 0, String(r.d?.appCount))
const 源 = r.d?.source
r = await j('GET', '/api/appstore/source-status')
check('重测后 connected=true', r.d?.connected === true, JSON.stringify(r.d?.status))
check('记录实际使用的源', /^https?:\/\//.test(r.d?.source || ''), r.d?.source)
check('缓存时间已记录', !!r.d?.cachedAt, r.d?.cachedAt)

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/appstore', { waitUntil: 'networkidle' })
await p.waitForSelector('.app-card', { timeout: 60000 })
await p.waitForTimeout(1000)
const 工具条 = await p.locator('.toolbar').innerText()
check('工具条显示连接状态', /已连接|未连接|缓存过期|连接中/.test(工具条), 工具条.replace(/\s+/g, ' ').slice(0, 120))
check('不再有写死的「模板源已连接」裸文本', !/模板源已连接$/.test(工具条.replace(/\s+/g, ' ')), 工具条.replace(/\s+/g, ' ').slice(0, 100))
// 状态 chip 可点击重测
const chip = p.locator('.toolbar button.chip').first()
check('状态徽标是可点击按钮', await chip.count() >= 1)
const chipTitle = await chip.getAttribute('title').catch(() => '')
check('徽标显示候选源数', /候选源/.test(chipTitle || ''), chipTitle)
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)