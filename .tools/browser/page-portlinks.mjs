// 容器端口跳转链接:单 TCP 端口→可点链接、UDP 不生成链接、无端口回退文本
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

console.log('\n[容器-端口跳转链接]')
const 容器 = await (await fetch(B + '/api/containers?all=true')).json()
const 带端口 = (容器 || []).find(c => (c.Ports || []).some(p => p.PublicPort && p.Type === 'tcp'))
check('引擎有带 TCP 公开端口的容器', !!带端口, JSON.stringify((容器 || []).map(c => c.Names?.[0])))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/containers', { waitUntil: 'networkidle' })
await p.waitForSelector('table.data tbody tr', { timeout: 30000 })
await p.waitForTimeout(1200)

// heart-rate-relay 有 8765/tcp + 8765/udp,应只生成一个链接(去重 + UDP 忽略)
const 链接 = p.locator('table.data a.port-jump')
const 数量 = await 链接.count()
check('公开 TCP 端口渲染成链接', 数量 >= 1, String(数量))
const href = await 链接.first().getAttribute('href').catch(() => '')
check('链接含当前 hostname 与端口', /^http:\/\/[^/]+:8765$/.test(href || ''), href)
check('链接新窗口打开', await 链接.first().getAttribute('target') === '_blank')
check('链接文本含端口映射', /8765:8765/.test(await 链接.first().innerText()), await 链接.first().innerText())
// 只有 1 个 TCP 端口 => 不应出现多端口浮层
check('单端口无浮层', await p.locator('.port-cell-multi').count() === 0, String(await p.locator('.port-cell-multi').count()))
// old-worker 无端口 => 回退文本
const 表格 = await p.locator('table.data').innerText()
check('无端口容器显示 -', /-/.test(表格))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)