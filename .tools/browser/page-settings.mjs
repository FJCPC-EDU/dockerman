// 第 10 页:设置 —— 分类导航/KV持久化/教程源/侧边栏显隐/诊断
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

console.log('\n[10/12] 设置')
await p.goto(BASE + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)

const 文本 = await p.locator('.page').innerText()
check('显示分类导航', /常规.*部署.*服务.*通知/s.test(文本), 文本.slice(0, 100))
check('显示系统诊断', /系统诊断/.test(文本))
check('显示服务配置卡', /教程 RSS 源|侧边栏显隐/.test(文本))
check('显示版本更新卡', /版本更新|当前版本/.test(文本))

// 点击「服务」分类并验证持久化
await p.locator('.settings-cats .chip', { hasText: '服务' }).click()
await p.waitForTimeout(500)
const kv = await (await fetch(BASE + '/api/settings/kv')).json()
check('分类选择持久化到 KV', kv['settings.category'] === 'services', JSON.stringify(kv['settings.category']))

// 教程源保存
const 输入 = p.locator('.setting-card input[placeholder*="feed.xml"]')
if (await 输入.count()) {
  await 输入.fill('https://www.ruanyifeng.com/blog/atom.xml')
  const 保存按钮 = p.locator('.setting-card', { hasText: '教程 RSS 源' }).getByRole('button', { name: '保存' })
  await 保存按钮.click()
  await p.waitForTimeout(800)
  const t = await (await fetch(BASE + '/api/tutorials')).json()
  check('教程源已保存', t.source.includes('ruanyifeng'), t.source)
} else {
  check('教程源输入框存在', false, '未找到')
}

// 侧边栏显隐:取消勾选「教程」→ 侧栏应少一项
const 导航前 = await p.locator('.sidebar .nav-item').count()
const 教程勾选 = p.locator('.setting-card', { hasText: '侧边栏显隐' }).locator('input[type=checkbox]').first()
await 教程勾选.uncheck()
await p.waitForTimeout(700)
const kv2 = await (await fetch(BASE + '/api/settings/kv')).json()
check('侧边栏显隐写入 KV', (kv2['sidebar.hidden'] || '').includes('tutorials'), kv2['sidebar.hidden'])
// 重新加载页面后侧栏生效
await p.reload({ waitUntil: 'networkidle' })
await p.waitForTimeout(1000)
const 导航后 = await p.locator('.sidebar .nav-item').count()
check('刷新后侧栏隐藏生效', 导航后 < 导航前, `${导航前} -> ${导航后}`)
// 复原
await fetch(BASE + '/api/settings/kv/sidebar.hidden', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: '{}' }),
})

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)