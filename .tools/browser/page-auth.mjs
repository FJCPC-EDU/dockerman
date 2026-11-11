// 登录认证(opt-in):默认关闭放行 / 启用后需 token / 登录页 UI / 改密码旧令牌失效。
// 关键安全约束:末尾 finally 必须恢复 enabled=false,否则会锁死后续全部测试与自动迭代链路。
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

const PWD = 'e2epass123'
let currentToken = '' // 始终保存当前有效令牌,供 finally 关闭认证
const raw = (m, p, b, tok) => fetch(B + p, {
  method: m,
  headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) },
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(30000),
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

async function 关闭认证() {
  // 用当前令牌关闭;若令牌失效则重新登录后关闭
  let r = await raw('POST', '/api/auth/config', { enabled: false }, currentToken)
  if (r.s !== 200 && currentToken) {
    const login = await raw('POST', '/api/auth/login', { username: 'admin', password: PWD })
    if (login.d?.token) { currentToken = login.d.token; r = await raw('POST', '/api/auth/config', { enabled: false }, currentToken) }
  }
  const st = await raw('GET', '/api/auth/status')
  return st.d?.enabled === false
}

console.log('\n[设置-登录认证 opt-in]')
let b
try {
  // 前置:确保从关闭状态开始
  await 关闭认证()
  let r = await raw('GET', '/api/auth/status')
  check('默认认证关闭', r.d?.enabled === false, JSON.stringify(r.d))
  check('默认关闭时 /api/overview 免 token', (await raw('GET', '/api/overview')).s === 200)

  // 启用认证
  r = await raw('POST', '/api/auth/config', { enabled: true, username: 'admin', password: PWD })
  check('启用认证返回 token', r.s === 200 && !!r.d?.token, String(r.s))
  currentToken = r.d?.token || ''
  check('启用后无 token 被拒 401', (await raw('GET', '/api/overview')).s === 401)
  check('带 token 可访问', (await raw('GET', '/api/overview', null, currentToken)).s === 200)
  r = await raw('POST', '/api/auth/login', { username: 'admin', password: 'wrongpass' })
  check('错误密码 401', r.s === 401, String(r.s))
  r = await raw('POST', '/api/auth/login', { username: 'admin', password: PWD })
  check('正确密码登录', r.s === 200 && !!r.d?.token, String(r.s))
  currentToken = r.d?.token || currentToken
  r = await raw('GET', '/api/auth/me', null, currentToken)
  check('当前用户正确', r.d?.username === 'admin' && r.d?.enabled === true, JSON.stringify(r.d))

  // 浏览器:干净上下文打开应显示登录页
  b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
  const ctx = await b.newContext({ viewport: { width: 1600, height: 950 } })
  const p = await ctx.newPage()
  const errs = []
  p.on('pageerror', e => errs.push(e.message))
  await p.goto(B + '/', { waitUntil: 'networkidle' })
  await p.waitForTimeout(1200)
  const 登录页文本 = await p.locator('form[aria-label="登录"]').innerText().catch(() => '')
  check('未登录显示登录页', /Dockerman|请登录/.test(登录页文本), 登录页文本.slice(0, 80))
  // 填错密码
  await p.locator('form[aria-label="登录"] input[type=password]').fill('wrong')
  await p.locator('form[aria-label="登录"] button[type=submit]').click()
  await p.waitForTimeout(600)
  check('登录页错误有反馈', /错误|密码/.test(await p.locator('form[aria-label="登录"]').innerText().catch(() => '')))
  // 正确登录
  await p.locator('form[aria-label="登录"] input[type=password]').fill(PWD)
  await p.locator('form[aria-label="登录"] button[type=submit]').click()
  await p.waitForTimeout(1400)
  check('登录成功进入主界面', await p.locator('.layout').count() >= 1 || await p.locator('form[aria-label="登录"]').count() === 0)
  check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
  await ctx.close()

  // 改密码:旧 token 失效
  r = await raw('POST', '/api/auth/change-password', { oldPassword: PWD, newPassword: 'e2enew456' }, currentToken)
  check('改密码成功', r.s === 200 && !!r.d?.token, String(r.s))
  check('旧 token 立即失效', (await raw('GET', '/api/overview', null, currentToken)).s === 401)
  currentToken = r.d?.token || currentToken
  check('新 token 有效', (await raw('GET', '/api/overview', null, currentToken)).s === 200)
  // 改回原密码,避免留下 newpass 状态
  r = await raw('POST', '/api/auth/change-password', { oldPassword: 'e2enew456', newPassword: PWD }, currentToken)
  currentToken = r.d?.token || currentToken

  // 改用户名
  r = await raw('POST', '/api/auth/change-username', { newUsername: 'root', password: PWD }, currentToken)
  check('改用户名成功', r.s === 200 && r.d?.username === 'root', JSON.stringify(r.d))
  currentToken = r.d?.token || currentToken
  check('旧用户名登录失败', (await raw('POST', '/api/auth/login', { username: 'admin', password: PWD })).s === 401)
  const rl = await raw('POST', '/api/auth/login', { username: 'root', password: PWD })
  check('新用户名登录成功', rl.s === 200, String(rl.s))
  currentToken = rl.d?.token || currentToken

  // 设置页有认证分区(带 token 上下文)
  const ctx2 = await b.newContext({ viewport: { width: 1600, height: 950 } })
  await ctx2.addInitScript(t => localStorage.setItem('dockerman_token', t), currentToken)
  const p2 = await ctx2.newPage()
  await p2.goto(B + '/settings', { waitUntil: 'networkidle' })
  await p2.waitForTimeout(1200)
  check('设置页有「登录认证」分区', /登录认证/.test(await p2.locator('.page').innerText()))
  await ctx2.close()
  await b.close()
  b = null
} finally {
  // 无论如何都恢复默认关闭,保证后续测试与自动迭代链路不被锁死
  const 恢复 = await 关闭认证()
  check('finally: 恢复默认关闭', 恢复)
  check('finally: 免 token 访问恢复', (await raw('GET', '/api/overview')).s === 200)
  if (b) await b.close().catch(() => {})
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)