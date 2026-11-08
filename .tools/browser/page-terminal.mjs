// 第 7 页:容器终端 —— 在真实 Docker 上打开 shell 并执行命令
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://10.0.0.3:8081'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

const 容器 = await (await fetch(BASE + '/api/containers')).json()
const 运行中 = 容器.filter(c => c.State === 'running')
console.log(`\n[7/12] 容器终端(${BASE}) 运行中容器 ${运行中.length} 个`)

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.dismiss())

await p.goto(BASE + '/containers', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)

// 选一个带 shell 的容器:优先 alpine / debian 系
const 优先 = ['dockerman', 'litepan', 'vaultwarden', 'alpine']
let 目标 = 运行中.find(c => 优先.some(k => (c.Names?.[0] || '').includes(k))) || 运行中[0]
if (!目标) { console.log('  ✗ 没有运行中的容器,跳过'); process.exit(1) }
const 目标名 = (目标.Names?.[0] || '').replace(/^\//, '')
console.log('  目标容器:', 目标名)

await p.locator('table.data tbody tr', { hasText: 目标名 }).first().click()
await p.waitForTimeout(1000)

await p.locator('.detail button', { hasText: '终端' }).click()
await p.waitForTimeout(2500)

const 弹窗 = await p.locator('.modal').isVisible().catch(() => false)
check('终端弹窗打开', 弹窗)
const 有终端 = await p.locator('.xterm').isVisible().catch(() => false)
check('xterm 渲染成功', 有终端)

const 状态 = await p.locator('.modal .chip').first().innerText().catch(() => '')
check('WebSocket 已连接', 状态 === '已连接', 状态)

// 输入命令
await p.locator('.xterm-helper-textarea').click({ force: true })
await p.waitForTimeout(400)
await p.keyboard.type('echo dockerman-ok-$((3+4))')
await p.keyboard.press('Enter')
await p.waitForTimeout(2000)

const 屏幕 = await p.locator('.xterm-screen').innerText().catch(() => '')
check('命令回显并执行', /dockerman-ok-7/.test(屏幕), JSON.stringify(屏幕.slice(-160)))

// pwd / ls 也验证一下
await p.keyboard.type('id -u')
await p.keyboard.press('Enter')
await p.waitForTimeout(1500)
const 屏幕2 = await p.locator('.xterm-screen').innerText().catch(() => '')
check('第二条命令也正常', /^0$/m.test(屏幕2) || /uid=/.test(屏幕2) || 屏幕2.length > 屏幕.length,
  JSON.stringify(屏幕2.slice(-120)))

// 关闭
await p.locator('.modal-foot button', { hasText: '关闭' }).click()
await p.waitForTimeout(600)
check('关闭后弹窗消失', !(await p.locator('.modal').isVisible().catch(() => false)))

// 未运行容器应被拒绝
const 已停 = 容器.find(c => c.State !== 'running')
if (已停) {
  const 名 = (已停.Names?.[0] || '').replace(/^\//, '')
  await p.locator('table.data tbody tr', { hasText: 名 }).first().click()
  await p.waitForTimeout(800)
  await p.locator('.detail button', { hasText: '终端' }).click()
  await p.waitForTimeout(1200)
  const 提示 = await p.locator('.notice.err').first().innerText().catch(() => '')
  check('未运行容器给出明确提示', /未运行/.test(提示), 提示)
} else {
  check('未运行容器给出明确提示', true, '(没有已停止的容器,跳过)')
}

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)