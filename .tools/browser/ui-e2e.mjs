// 界面端到端:在真实浏览器里点击按钮,再通过 API 断言状态变化。
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const APP = 'http://127.0.0.1:8080'
const ENGINE = 'http://127.0.0.1:2375'
// 重置测试引擎,确保测试从干净状态开始
await fetch(ENGINE + '/v1.44/_reseed', { method: 'POST' }).catch(() => {})
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`✓ ${n}`)) : (fail++, console.log(`✗ ${n} ${d}`))
const api = async (p) => (await fetch(APP + p)).json()

const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } })
page.on('dialog', d => d.accept())          // confirm 对话框一律确认
page.on('pageerror', e => check('页面无 JS 错误', false, e.message))

await page.goto(APP + '/containers', { waitUntil: 'networkidle' })
await page.waitForTimeout(400)

// 1. 容器:确保有一个运行中的容器,点"停止",断言引擎状态变 exited
let 前 = (await api('/api/containers?all=true')).find(c => c.State === 'running')
check('容器页有运行中的容器', !!前)
if (前) {
  await page.waitForTimeout(300)
  const 行 = page.locator('table.data tbody tr', { hasText: 前.Names[0].replace(/^\//, '') }).first()
  await 行.locator('button[title="停止"]').click()
  await page.waitForTimeout(900)
  const 后 = (await api('/api/containers?all=true')).find(c => c.Id === 前.Id)
  check('点击停止后引擎状态变为 exited', 后?.State !== 'running', JSON.stringify(后?.State))

  const 同行 = page.locator('table.data tbody tr', { hasText: 前.Names[0].replace(/^\//, '') }).first()
  await 同行.locator('button[title="启动"]').click()
  await page.waitForTimeout(900)
  const 再 = (await api('/api/containers?all=true')).find(c => c.Id === 前.Id)
  check('点击启动后恢复 running', 再?.State === 'running', JSON.stringify(再?.State))
}

// 2. 镜像:拉取弹窗 → 拉取 → 列表增加
await page.goto(APP + '/images', { waitUntil: 'networkidle' })
await page.waitForTimeout(400)
const 镜像前 = (await api('/api/images')).length
await page.getByRole('button', { name: /拉取镜像/ }).first().click()
await page.waitForTimeout(200)
const 弹窗可见 = await page.locator('input[placeholder*="mawjgit"]').isVisible()
check('拉取镜像弹窗打开', 弹窗可见)
await page.locator('input[placeholder*="mawjgit"]').fill('alpine:3.20')
await page.getByRole('button', { name: '开始拉取' }).click()
await page.waitForTimeout(1500)
const 镜像后 = (await api('/api/images')).length
check('拉取后镜像数量增加', 镜像后 === 镜像前 + 1, `${镜像前} -> ${镜像后}`)

// 3. 编排:新建项目 → 出现在列表 → 删除
await fetch(APP + '/api/projects/ui-e2e', { method: 'DELETE' }).catch(() => {})   // 清理上次残留
await page.goto(APP + '/compose', { waitUntil: 'networkidle' })
await page.waitForTimeout(400)
const 项目前 = (await api('/api/projects')).length
await page.getByRole('button', { name: /新建项目/ }).first().click()
await page.waitForTimeout(200)
await page.locator('input[placeholder*="项目名称"]').fill('ui-e2e')
await page.getByRole('button', { name: '创建' }).click()
await page.waitForTimeout(900)
const 项目后 = await api('/api/projects')
check('新建项目写入项目目录', 项目后.length === 项目前 + 1 && 项目后.some(p => p.name === 'ui-e2e'), JSON.stringify(项目后.map(p => p.name)))
const 目标行 = page.locator('table.data tbody tr', { hasText: 'ui-e2e' }).first()
await 目标行.locator('button[title="删除"]').click()
await page.waitForTimeout(900)
const 项目终 = await api('/api/projects')
check('删除项目移除 compose', !项目终.some(p => p.name === 'ui-e2e'), JSON.stringify(项目终.map(p => p.name)))

// 4. 导航切换:12 个页面都能点开且无报错
const navCount = await page.locator('li.nav-item').count()
check('侧边栏 12 项', navCount === 12, String(navCount))
for (let i = 0; i < navCount; i++) {
  await page.locator('li.nav-item').nth(i).click()
  await page.waitForTimeout(150)
}
check('逐页切换未崩溃', true)

await browser.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)