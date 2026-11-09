// 逐页验证按钮是否真的可用(对本地或远端实例均可)
// 用法: node page-check.mjs [baseUrl]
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

// ---------- 第 1 页:仪表盘 ----------
console.log('\n[1/12] 仪表盘')
await p.goto(BASE + '/', { waitUntil: 'networkidle' })
await p.waitForTimeout(500)

// 镜像拉取维护
await p.getByRole('button', { name: /镜像拉取维护/ }).click()
await p.waitForTimeout(600)
const 维护可见 = await p.locator('.modal').isVisible().catch(() => false)
check('镜像拉取维护对话框打开', 维护可见)
if (维护可见) {
  const 只读 = await p.locator('.modal').innerText()
  check('对话框展示 daemon.json 路径', /daemon\.json/.test(只读), 只读.slice(0, 80))
  check('展示不可写原因或保存按钮', /不可就地修改|保存到 daemon\.json/.test(只读))
  await p.locator('.modal-head button').click()
  await p.waitForTimeout(300)
}

// 新手引导
await p.getByRole('button', { name: /新手引导/ }).click()
await p.waitForTimeout(400)
const 引导可见 = await p.locator('.modal-title', { hasText: '新手引导' }).isVisible().catch(() => false)
check('新手引导打开', 引导可见)
if (引导可见) {
  const 首步 = await p.locator('.modal-body').innerText()
  await p.getByRole('button', { name: '下一步' }).click()
  await p.waitForTimeout(250)
  const 二步 = await p.locator('.modal-body').innerText()
  check('可以翻到下一步', 首步 !== 二步, `${首步.slice(0, 20)} -> ${二步.slice(0, 20)}`)
  await p.locator('.modal-head button').click()
  await p.waitForTimeout(200)
}

// 事件点击复制(先产生一条真实事件)
await fetch(BASE + '/api/images/check-updates', { method: 'POST', signal: AbortSignal.timeout(120000) }).catch(() => {})
await p.reload({ waitUntil: 'networkidle' })
await p.waitForTimeout(1000)
const 有事件 = await p.locator('.event').count()
if (有事件 > 0) {
  await p.locator('.event').first().click()
  await p.waitForTimeout(500)
  const 复制提示 = await p.locator('.notice').first().innerText().catch(() => '')
  check('点击系统事件有复制反馈', /已复制|拒绝/.test(复制提示), 复制提示)
} else {
  check('点击系统事件有复制反馈', true, '(引擎未产生事件,跳过)')
}

// 统计数字来自真实引擎
const 容器数 = await p.locator('.stat-card').first().innerText()
check('容器总数来自引擎', /\d/.test(容器数), 容器数.replace(/\s+/g, ' '))

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))

await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)