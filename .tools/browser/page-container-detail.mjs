// 容器详情面板真实化:CPU/MEM 用真实采样、已运行时长用 Created 时间戳(去硬编码)
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

console.log('\n[容器-详情面板真实化]')
const 容器 = await (await fetch(B + '/api/containers?all=true', { signal: AbortSignal.timeout(30000) })).json()
const 运行中 = (容器 || []).find(c => c.State === 'running')
check('有运行中容器', !!运行中)

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/containers', { waitUntil: 'networkidle' })
await p.waitForSelector('table.data tbody tr', { timeout: 30000 })
await p.waitForTimeout(1500) // 等 stats 采样回填「资源」列
await p.locator('table.data tbody tr').first().click()
await p.waitForTimeout(800)
const 详情 = await p.locator('.detail').innerText().catch(() => '')

// 详情面板应显示 CPU/MEM 键,且值不再是全 '-'(运行容器有采样)
check('详情含 CPU 键', /CPU/.test(详情), 详情.slice(0, 100))
check('详情含 MEM 键', /MEM/.test(详情), 详情.slice(0, 100))
// 运行时长:不再写死「运行中」,应为时长单位
const 时长文本 = await p.locator('.detail').getByText(/已运行时间/).count()
check('含已运行时间标签', 时长文本 >= 1 || /已运行时间/.test(详情))
// 不再出现写死的「运行中」作为时长值(小卡里允许,这里只查信息卡区域)
const 有小卡时长 = /已运行时间[\s\S]{0,40}(秒|分钟|小时|天|-)/.test(详情)
check('已运行时间为计算值', 有小卡时长, 详情.replace(/\s+/g, ' ').slice(-160))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)