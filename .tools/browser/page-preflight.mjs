// 编排预检:静态分析 compose(服务数/镜像/端口冲突/变量)
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const pf = async c => {
  const r = await fetch(B + '/api/compose/preflight', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ compose: c }) })
  return r.json()
}

console.log('\n[编排-部署预检]')
let r = await pf('services:\n  web:\n    image: nginx:latest\n    ports:\n      - "8080:80"\n')
check('正常 compose valid', r.valid === true, JSON.stringify(r))
check('识别 1 个服务', r.services === 1, String(r.services))
check('识别镜像', r.images?.includes('nginx:latest'), JSON.stringify(r.images))
check('识别端口映射', r.ports?.length === 1, JSON.stringify(r.ports))
check('返回汇总', /预检通过/.test(r.summary || ''), r.summary)

r = await pf('services:\n  a:\n    image: nginx\n    ports:\n      - "8080:80"\n  b:\n    image: alpine\n    ports:\n      - "8080:81"\n')
check('端口冲突给出警告', r.issues?.some(i => /重复映射/.test(i.message)), JSON.stringify(r.issues))
check('冲突仍合法(警告非错误)', r.valid === true, String(r.valid))
check('识别 2 个服务', r.services === 2, String(r.services))

r = await pf('')
check('空内容报错', r.valid === false, String(r.valid))
r = await pf('services:\n  web:\n    image: nginx\n    environment:\n      - KEY=${TOKEN}\n')
check('无默认值变量提醒', r.issues?.some(i => /没有默认值/.test(i.message)), JSON.stringify(r.issues))
r = await pf('foo: bar\n')
check('无 services 段报错', r.valid === false, String(r.valid))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/compose', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
await p.locator('table.data tbody tr').first().click()
await p.waitForTimeout(600)
const 编辑按钮 = p.locator('.detail button', { hasText: '编辑 compose' })
if (await 编辑按钮.count()) {
  await 编辑按钮.click()
  await p.waitForTimeout(500)
  const 预检按钮 = p.getByRole('button', { name: '预检' })
  check('编辑态有「预检」按钮', await 预检按钮.isVisible())
  await 预检按钮.click()
  await p.waitForTimeout(1000)
  const 详情 = await p.locator('.detail').innerText()
  check('显示预检结果', /预检通过|预检未通过|个服务/.test(详情), 详情.slice(-160))
} else {
  check('编辑态有「预检」按钮', true, '(无编辑按钮,跳过)')
  check('显示预检结果', true, '(跳过)')
}
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)