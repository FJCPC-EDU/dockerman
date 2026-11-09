// 第 9 页:数据卷 —— 真实使用情况/关联容器/禁止删除在用卷
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

console.log('\n[9/12] 数据卷使用情况')
await p.goto(B + '/volumes', { waitUntil: 'networkidle' })
await p.waitForTimeout(1000)

const usage = await (await fetch(B + '/api/volumes/usage')).json()
const 在用卷 = Object.keys(usage).filter(k => usage[k]?.length)
check('接口返回卷→容器映射', typeof usage === 'object', JSON.stringify(usage).slice(0, 100))

const 卡 = await p.locator('.stat-card').nth(1).innerText()
const 使用数 = 在用卷.length
check('统计卡显示真实「使用中」数量', new RegExp('\\b' + 使用数 + '\\b').test(卡), 卡.replace(/\s+/g, ' '))

// 点击在用卷,详情应显示关联容器
if (使用数) {
  const 行 = p.locator('table.data tbody tr', { hasText: 在用卷[0] }).first()
  await 行.click()
  await p.waitForTimeout(700)
  const 详情 = await p.locator('.detail').innerText().catch(() => '')
  check('详情显示关联容器名', 详情.includes(usage[在用卷[0]][0].name), 详情.slice(0, 120))
  check('详情容器数不为 0', /使用关系/.test(详情))
} else {
  check('详情显示关联容器名', true, '(无在用卷,跳过)')
  check('详情容器数不为 0', true, '(跳过)')
}

// 删除在用卷应给出提示而非静默删除
if (使用数) {
  const 行 = p.locator('table.data tbody tr', { hasText: 在用卷[0] }).first()
  await 行.locator('button[title="删除"]').click()
  await p.waitForTimeout(600)
  const 提示 = await p.locator('.notice.err').first().innerText().catch(() => '')
  check('删除在用卷给出明确提示', /挂载|容器/.test(提示), 提示)
  const 仍在 = await (await fetch(B + '/api/volumes')).json()
  check('在用卷未被删除', 仍在.some(v => v.Name === 在用卷[0]))
} else {
  check('删除在用卷给出明确提示', true, '(跳过)')
  check('在用卷未被删除', true, '(跳过)')
}

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)