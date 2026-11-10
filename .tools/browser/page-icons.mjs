// 应用商店真实图标:模板 logo 渲染 + 失败回退
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

console.log('\n[应用商店-真实图标]')
const list = await (await fetch(B + '/api/appstore/apps')).json()
const 有logo = (list.apps || []).filter(a => a.logo).length
check('模板列表含 logo 字段', 有logo > 0, String(有logo))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/appstore', { waitUntil: 'networkidle' })
await p.waitForSelector('.app-card', { timeout: 30000 })
await p.waitForTimeout(1500)
const 图片数 = await p.locator('.app-card img').count()
const 卡片数 = await p.locator('.app-card').count()
check('卡片渲染真实 logo', 图片数 > 0, `${图片数}/${卡片数}`)
const src = await p.locator('.app-card img').first().getAttribute('src').catch(() => '')
check('logo 是 http(s) 地址', /^https?:\/\//.test(src || ''), src)
await p.evaluate(() => document.querySelectorAll('.app-card img').forEach(i => i.dispatchEvent(new Event('error'))))
await p.waitForTimeout(500)
const 回退 = await p.locator('.app-card div[aria-hidden="true"]').count()
check('加载失败回退首字母色块', 回退 > 0, String(回退))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)