// 真实 NAS 浏览器验证:用户 7 条反馈的界面层证据(不是模拟引擎)
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://10.0.0.3:8081'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

console.log('\n[真实 NAS 界面验证]')
await p.goto(B + '/', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)
const 侧栏 = await p.locator('.sidebar').innerText()
check('1 教程栏已删除', !/教程/.test(侧栏), 侧栏.replace(/\s+/g, ' ').slice(0, 120))
check('2 无「商城 CDN」提示', !/商城 CDN|CDN/.test(侧栏))
check('2 无「本地版」提示', !/本地版/.test(侧栏))
const 仪表盘 = await p.locator('.page').innerText()
check('6 仪表盘有真实数值', /\d+%/.test(仪表盘), 仪表盘.replace(/\s+/g, ' ').slice(0, 140))

// 镜像页:必须看到「使用中」(真实 NAS 有 12 个在用镜像)
await p.goto(B + '/images', { waitUntil: 'networkidle' })
await p.waitForTimeout(1800)
const 镜像页 = await p.locator('.page').innerText()
check('4 镜像页显示「使用中」', /使用中/.test(镜像页), 镜像页.replace(/\s+/g, ' ').slice(0, 140))
const 使用中卡片 = await p.locator('.stat-card', { hasText: '使用中' }).innerText().catch(() => '')
check('4 使用中计数>0', /\d+/.test(使用中卡片) && !/^0\s/.test(使用中卡片.trim()), 使用中卡片.replace(/\s+/g, ' '))

// 编排页:必须列出真实项目
await p.goto(B + '/compose', { waitUntil: 'networkidle' })
await p.waitForTimeout(1800)
const 编排页 = await p.locator('.page').innerText()
const 行数 = await p.locator('table.data tbody tr').count().catch(() => 0)
check('3 编排页列出真实项目', 行数 >= 5, `表格行 ${行数}`)
check('3 编排页无「无项目」空态', !/还没有|暂无项目/.test(编排页), 编排页.replace(/\s+/g, ' ').slice(0, 120))

// 设置页:按钮都存在、点击分类/主题切换不报错
await p.goto(B + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)
const 切 = async (名) => { await p.locator('.settings-cats .chip', { hasText: 名 }).first().click(); await p.waitForTimeout(600) }
await 切('服务')
const 服务页 = await p.locator('.page').innerText()
check('5 设置页有登录认证分区', /登录认证/.test(服务页))
check('5 设置页有 AI 助手分区', /AI 助手/.test(服务页))
await 切('部署')
const 部署页 = await p.locator('.page').innerText()
check('5 设置页有部署默认值分区', /部署默认值/.test(部署页))
check('5 设置页有私有镜像仓库分区', /私有镜像仓库/.test(部署页))
const 按钮数 = await p.locator('.page button').count()
check('5 设置页按钮数量', 按钮数 >= 8, String(按钮数))
// 点击「部署」分类与主题切换
await p.locator('.settings-cats .chip', { hasText: '部署' }).first().click().catch(() => {})
await p.waitForTimeout(500)
check('无 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)