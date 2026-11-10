// 仪表盘系统资源:真实采样(非硬编码)
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

console.log('\n[仪表盘-系统资源]')
const s = await (await fetch(B + '/api/system/stats')).json()
check('接口返回 cpuPct', typeof s.cpuPct === 'number', String(s.cpuPct))
check('接口返回内存', typeof s.memUsed === 'number' && typeof s.memLimit === 'number')
check('接口返回磁盘', typeof s.diskUsed === 'number' && typeof s.diskTotal === 'number')
check('接口返回核心数', typeof s.cpus === 'number', String(s.cpus))
check('百分比在 0-100', [s.cpuPct, s.memPct, s.diskPct].every(v => v >= 0 && v <= 100), JSON.stringify([s.cpuPct, s.memPct, s.diskPct]))
check('含来源说明', /采样|估算/.test(s.note || ''), s.note)

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
const 面板 = await p.locator('.res-panel').innerText()
check('面板含 CPU/内存/磁盘', /CPU/.test(面板) && /内存/.test(面板) && /磁盘/.test(面板))
check('不再有硬编码 65.9%', !面板.includes('65.9'))
check('不再有硬编码 46.4%', !面板.includes('46.4'))
check('不再有硬编码 44.1%', !面板.includes('44.1'))
check('显示真实核心数', s.cpus > 0 ? 面板.includes(String(s.cpus) + ' 核') : true, 面板.slice(0, 120))
const 条 = await p.locator('.res-item').count()
check('三条资源卡', 条 === 3, String(条))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)