// 设置页私有镜像仓库:CRUD + 密码脱敏/保留 + 重复校验 + UI
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(30000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

console.log('\n[设置-私有镜像仓库]')
await j('POST', '/api/image-registry', { registries: [] })
let r = await j('POST', '/api/image-registry', { registries: [
  { name: '我的仓库', url: 'registry.example.com', username: 'admin', password: 'secret123' },
  { name: 'Docker Hub', url: 'docker.io', username: '', password: '' },
] })
check('保存返回 200', r.s === 200, String(r.s))
r = await j('GET', '/api/image-registry')
const regs = r.d?.registries || []
check('返回 2 条仓库', regs.length === 2, String(regs.length))
const 私有 = regs.find(x => x.url === 'registry.example.com')
check('密码脱敏(不回传明文)', 私有?.passwordSet === true && !私有?.password, JSON.stringify(私有))
check('docker.io 标记为默认', regs.some(x => x.url === 'docker.io' && x.isDefault), JSON.stringify(regs))

// 编辑保留密码
r = await j('POST', '/api/image-registry', { registries: [{ name: '我的仓库', url: 'registry.example.com', username: 'admin2', password: '' }] })
check('空密码编辑成功', r.s === 200, String(r.s))
r = await j('GET', '/api/image-registry')
check('改用户名后密码仍保留', r.d?.registries?.[0]?.passwordSet === true && r.d?.registries?.[0]?.username === 'admin2', JSON.stringify(r.d?.registries?.[0]))

// 重复地址
r = await j('POST', '/api/image-registry', { registries: [
  { name: 'a', url: 'x.com', password: '' }, { name: 'b', url: 'x.com', password: '' },
] })
check('重复地址被拒', r.s === 400, String(r.s))
// 空地址
r = await j('POST', '/api/image-registry', { registries: [{ name: '', url: '', password: '' }] })
check('空地址被拒', r.s === 400, String(r.s))

// 前端 UI
const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
const 文本 = await p.locator('.page').innerText()
check('设置页有「私有镜像仓库」分区', /私有镜像仓库/.test(文本))
check('显示已保存仓库', /我的仓库|registry.example.com/.test(文本), 文本.slice(0, 120))
check('有「添加仓库」按钮', await p.getByRole('button', { name: /添加仓库/ }).count() >= 1)
await p.getByRole('button', { name: /添加仓库/ }).first().click()
await p.waitForTimeout(300)
const 地址框 = await p.locator('input[placeholder*="registry.example.com"]').count()
check('点击后出现地址输入框', 地址框 >= 1, String(地址框))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))

await j('POST', '/api/image-registry', { registries: [] })
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)