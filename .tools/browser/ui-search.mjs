// 全局搜索与通知面板交互测试
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const APP = 'http://127.0.0.1:8080'
await fetch('http://127.0.0.1:2375/v1.44/_reseed', { method: 'POST' }).catch(() => {})

let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`✓ ${n}`)) : (fail++, console.log(`✗ ${n} ${d}`))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(APP + '/', { waitUntil: 'networkidle' })

// 全局搜索
await p.locator('.search-trigger').click()
await p.waitForTimeout(400)
check('点击搜索框打开面板', await p.locator('.palette').isVisible())
await p.locator('.palette input').fill('容器')
await p.waitForTimeout(400)
const 条数 = await p.locator('.palette-item').count()
check('输入关键字有结果', 条数 > 0, String(条数))
await p.locator('.palette input').press('Enter')
await p.waitForTimeout(400)
check('回车跳转到目标页', (await p.evaluate(() => location.pathname)) === '/containers',
  await p.evaluate(() => location.pathname))
check('跳转后面板关闭', !(await p.locator('.palette').isVisible().catch(() => false)))

// Ctrl+K 快捷键
await p.keyboard.press('Control+k')
await p.waitForTimeout(300)
check('Ctrl+K 打开搜索', await p.locator('.palette').isVisible())
await p.keyboard.press('Escape')
await p.waitForTimeout(200)
check('Esc 关闭搜索', !(await p.locator('.palette').isVisible().catch(() => false)))

// 通知面板
await p.locator('button[title="通知"]').click()
await p.waitForTimeout(700)
check('通知面板打开', await p.locator('.notify-panel').isVisible())
const 通知数 = await p.locator('.notify-item').count()
check('通知面板有内容', 通知数 > 0, String(通知数))
await p.locator('.notify-item').first().click()
await p.waitForTimeout(400)
check('点击通知跳转并关闭', !(await p.locator('.notify-panel').isVisible().catch(() => false)))

// 端口页:搜索 + 复制 + 备注
await p.goto(APP + '/ports', { waitUntil: 'networkidle' })
await p.waitForTimeout(300)
const 全部行 = await p.locator('table.ports tbody tr').count()
const 端口数据 = await (await fetch(APP + '/api/ports')).json()
const 目标端口 = 端口数据.tcp?.[0]?.port || 端口数据.udp?.[0]?.port || '8765'
await p.locator('.search-field input').fill(目标端口)
await p.waitForTimeout(400)
const 端口列 = await p.locator('table.ports tbody tr td:first-child').allInnerTexts()
const 过滤后 = 端口列.length
// 搜索端口号后,可见行都应包含该端口号(TCP/UDP 同名端口会各命中一行,属正常)
const 全部匹配 = 过滤后 > 0 && 端口列.every(t => t.trim() === 目标端口)
check('端口搜索生效', 全部匹配, `共 ${全部行} 行,搜 ${目标端口} 后 ${过滤后} 行: ${端口列.join(',')}`)
await p.locator('.note-input').first().fill('测试备注')
await p.waitForTimeout(200)
check('端口备注可输入', (await p.locator('.note-input').first().inputValue()) === '测试备注')
await p.locator('.search-field input').fill('')
await p.waitForTimeout(200)
await p.locator('.port-panel').first().locator('button[title="复制端口"]').first().click()
await p.waitForTimeout(400)
check('复制端口有提示', await p.locator('.notice').first().isVisible().catch(() => false))

check('全程无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)