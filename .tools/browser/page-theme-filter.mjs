// 主题切换(含夜间)真实生效 + 设置页分类/搜索筛选
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))

console.log('\n[主题 + 设置筛选]')
// 从浅色主题起步(主题会持久化,先重置为 forest)
await fetch(B + '/api/settings/kv/ui.theme', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ value: 'forest' }),
})
await p.goto(B + '/', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)

const 取主题 = () => p.evaluate(() => document.documentElement.getAttribute('data-theme'))
const 取背景 = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor)

const 初始主题 = await 取主题()
const 初始背景 = await 取背景()
check('初始有 data-theme', !!初始主题, String(初始主题))

// 点右上角月亮按钮,直到切到夜间(dark)
let 到夜间 = false
for (let i = 0; i < 12; i++) {
  await p.locator('button[title="切换主题"]').first().click()
  await p.waitForTimeout(320)
  if ((await 取主题()) === 'dark') { 到夜间 = true; break }
}
check('能切到夜间主题', 到夜间, String(await 取主题()))
const 夜背景 = await 取背景()
check('夜间背景真的变深', 夜背景 !== 初始背景, `${初始背景} -> ${夜背景}`)
const 是深色 = await p.evaluate(() => {
  const c = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number)
  return (c[0] + c[1] + c[2]) / 3 < 90
})
check('夜间为深色(rgb 均值<90)', 是深色, 夜背景)
const 文字色 = await p.evaluate(() => getComputedStyle(document.body).color)
check('夜间文字为浅色', await p.evaluate(() => {
  const c = getComputedStyle(document.body).color.match(/\d+/g).map(Number)
  return (c[0] + c[1] + c[2]) / 3 > 120
}), 文字色)

// 刷新后主题保持
await p.reload({ waitUntil: 'networkidle' })
await p.waitForTimeout(1000)
check('刷新后仍是夜间', (await 取主题()) === 'dark', String(await 取主题()))

// 设置页分类筛选(分类会持久化,先显式切到「常规」)
await p.goto(B + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)
const 可见卡片 = async () => p.evaluate(() =>
  [...document.querySelectorAll('.setting-card')].filter(el => el.offsetParent !== null)
    .map(el => (el.querySelector('.section-title')?.textContent || '').trim()))
await p.locator('.settings-cats .chip', { hasText: '常规' }).first().click()
await p.waitForTimeout(600)
let 常规 = await 可见卡片()
check('切「常规」显示引擎连接', 常规.some(t => t.includes('引擎连接')), 常规.join(','))
check('「常规」不含部署卡片', !常规.some(t => t.includes('部署默认值')), 常规.join(','))

await p.locator('.settings-cats .chip', { hasText: '部署' }).first().click()
await p.waitForTimeout(600)
const 部署 = await 可见卡片()
check('切「部署」显示部署卡片', 部署.some(t => t.includes('部署默认值') || t.includes('私有镜像仓库')), 部署.join(','))
check('切「部署」隐藏引擎连接', !部署.some(t => t.includes('引擎连接')), 部署.join(','))

await p.locator('.settings-cats .chip', { hasText: '通知' }).first().click()
await p.waitForTimeout(600)
const 通知 = await 可见卡片()
check('切「通知」显示通知渠道', 通知.some(t => t.includes('通知渠道')), 通知.join(','))

await p.locator('.settings-cats .chip', { hasText: '服务' }).first().click()
await p.waitForTimeout(600)
const 服务 = await 可见卡片()
check('切「服务」显示 AI 助手', 服务.some(t => t.includes('AI 助手')), 服务.join(','))

// 搜索筛选
await p.locator('.settings-cats .chip', { hasText: '常规' }).first().click()
await p.waitForTimeout(500)
await p.locator('input[placeholder="搜索设置项..."]').fill('主题')
await p.waitForTimeout(600)
const 搜 = await 可见卡片()
check('搜索「主题」命中外观卡', 搜.some(t => t.includes('外观')), 搜.join(','))

await p.locator('input[placeholder="搜索设置项..."]').fill('')
await p.waitForTimeout(400)
check('无 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)