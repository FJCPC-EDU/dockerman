// 镜像页「构建缓存」分段:视图切换/明细表格/清理按钮
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

console.log('\n[镜像-构建缓存]')
const api = await (await fetch(B + '/api/images/build-cache')).json()
check('后端返回缓存明细', Array.isArray(api.items), String(api.items?.length))
check('后端返回统计', typeof api.count === 'number' && typeof api.totalSize === 'number', JSON.stringify(api).slice(0, 100))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/images', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)

const 首段 = p.locator('.segmented').first()
check('有「镜像列表/构建缓存」分段', await 首段.locator('.seg', { hasText: '构建缓存' }).isVisible())
await 首段.locator('.seg', { hasText: '构建缓存' }).click()
await p.waitForTimeout(1300)
const 文本 = await p.locator('.page').innerText()
check('切换到构建缓存视图', /Docker 构建缓存明细/.test(文本), 文本.slice(0, 80))
check('显示缓存统计卡', /缓存条目/.test(文本))
const 行数 = await p.locator('table.data tbody tr').count()
check('缓存表格有行', 行数 === api.items?.length, `${行数}/${api.items?.length}`)
check('有「清理未使用」按钮', await p.getByRole('button', { name: '清理未使用' }).isVisible())
check('有「清理全部」按钮', await p.getByRole('button', { name: '清理全部' }).isVisible())

// 切回镜像列表(缓存视图工具栏里自带分段)
await p.getByRole('button', { name: '镜像列表' }).click()
await p.waitForTimeout(900)
check('能切回镜像列表', !/Docker 构建缓存明细/.test(await p.locator('.page').innerText()))

check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)