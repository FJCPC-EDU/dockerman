// 对远端实例做安全的逐页验证:只读 API + UI 渲染 + 非破坏性交互
// 不执行:prune、容器/镜像/卷/网络删除、部署启动
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://10.0.0.3:8081'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

const api = async p => {
  const r = await fetch(BASE + p, { signal: AbortSignal.timeout(20000) })
  return { status: r.status, json: await r.json().catch(() => null) }
}

console.log(`\n=== 远端只读验证 ${BASE} ===`)

// ---------- API 层 ----------
console.log('\n[API]')
for (const [path, 名] of [
  ['/api/health', '健康检查'],
  ['/api/overview', '总览'],
  ['/api/containers', '容器'],
  ['/api/images', '镜像'],
  ['/api/volumes', '卷'],
  ['/api/networks', '网络'],
  ['/api/projects', '编排项目'],
  ['/api/ports', '端口'],
  ['/api/cleanup/candidates', '清理候选'],
  ['/api/navigation', '导航'],
  ['/api/docker/daemon-config', 'daemon 配置'],
  ['/api/self-update', '自更新信息'],
  ['/api/settings', '设置'],
]) {
  const r = await api(path)
  check(`${名} 可用`, r.status === 200 && r.json !== null, `${r.status}`)
}

const 项目 = (await api('/api/projects')).json ?? []
check('编排项目来自目录扫描', 项目.length > 0, JSON.stringify(项目.map(p => p.name)))
check('项目带服务数与状态', 项目.every(p => typeof p.services === 'number' && typeof p.status === 'string'))

const 端口 = (await api('/api/ports')).json
check('端口页有真实映射', Array.isArray(端口?.tcp) && Array.isArray(端口?.udp),
  `tcp=${端口?.tcp?.length} udp=${端口?.udp?.length}`)

const 清理 = (await api('/api/cleanup/candidates')).json
check('清理候选来自引擎', Array.isArray(清理?.groups), String(清理?.groups?.length))

// 模板源走公网,偶发超时;缓存+多源回退后重试一次
let 商店 = (await api('/api/appstore/apps')).json
if (!Array.isArray(商店?.apps) || 商店.apps.length === 0) {
  await new Promise(r => setTimeout(r, 3000))
  商店 = (await api('/api/appstore/apps')).json
}
check('应用商店能拉模板', Array.isArray(商店?.apps) && 商店.apps.length > 0, String(商店?.apps?.length))

const 首个模板 = 商店?.apps?.[0]
const 引导 = await api('/api/appstore/apps/' + (首个模板?.id ?? ''))
check('模板详情可取', 引导.status === 200 && typeof 引导.json?.compose === 'string',
  String(引导.json?.compose ?? '').slice(0, 30))

const 自更新 = (await api('/api/self-update')).json
check('自更新可判定部署形态', typeof 自更新?.canUpdate === 'boolean', JSON.stringify(自更新?.canUpdate))
check('能读到当前版本', !!自更新?.revision, String(自更新?.revision).slice(0, 7))

// ---------- UI 层 ----------
const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.dismiss())   // 一律取消,避免误触破坏性操作

console.log('\n[页面渲染]')
const 页面 = [
  ['/', '仪表盘', '.stat-card'],
  ['/navigation', '导航页', '.nav-app, .group-panel'],
  ['/appstore', '应用商店', '.app-card'],
  ['/scheduled-tasks', '定时任务', '.table-card'],
  ['/compose', '编排', 'table.data'],
  ['/containers', '容器', 'table.data'],
  ['/images', '镜像', 'table.data'],
  ['/volumes', '数据卷', '.page'],
  ['/networks', '网络', 'table.data'],
  ['/ports', '端口', '.port-panel'],
  ['/cleanup', '空间清理', '.cleanup-group, .empty'],
  ['/settings', '设置', '.settings-grid'],
]
for (const [path, 名, 选择器] of 页面) {
  await p.goto(BASE + path, { waitUntil: 'networkidle' })
  const 有内容 = await p.waitForSelector(选择器, { timeout: 15000 }).then(() => true).catch(() => false)
  check(`${名} 页面渲染`, 有内容, `缺 ${选择器}`)
}

console.log('\n[非破坏性交互]')
// 全局搜索
await p.goto(BASE + '/', { waitUntil: 'networkidle' })
await p.locator('.search-trigger').click()
await p.waitForTimeout(400)
check('全局搜索可打开', await p.locator('.palette').isVisible().catch(() => false))
await p.locator('.palette input').fill('容器')
await p.waitForTimeout(400)
check('全局搜索有结果', (await p.locator('.palette-item').count()) > 0)
await p.keyboard.press('Escape')

// 镜像维护对话框
await p.getByRole('button', { name: /镜像拉取维护/ }).click()
await p.waitForTimeout(800)
check('镜像维护对话框打开', await p.locator('.modal').isVisible().catch(() => false))
const 维护文案 = await p.locator('.modal').innerText().catch(() => '')
check('显示 daemon.json 状态', /daemon\.json/.test(维护文案))
await p.locator('.modal-head button').click()

// 编排:选中项目看 compose
await p.goto(BASE + '/compose', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)
const 行数 = await p.locator('table.data tbody tr').count()
check('编排列表有项目行', 行数 > 0, String(行数))
const 详情 = await p.locator('.detail').innerText().catch(() => '')
check('详情面板显示项目信息', 详情.length > 0, 详情.slice(0, 40))

// 容器:详情面板日志
await p.goto(BASE + '/containers', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
const 容器行 = await p.locator('table.data tbody tr').count()
check('容器列表有行', 容器行 > 0, String(容器行))
const 容器详情 = await p.locator('.detail').innerText().catch(() => '')
check('容器详情面板有内容', 容器详情.length > 0, 容器详情.slice(0, 40))

// 设置:版本信息
await p.goto(BASE + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1000)
const 设置页 = await p.locator('.page').innerText()
check('设置页显示当前版本', /622e3e9|版本/.test(设置页), 设置页.slice(0, 80))
check('设置页显示项目根目录', /项目根目录|\/vol1\/|\/app\/|project/.test(设置页), 设置页.slice(0,100))

check('全程无 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '))

await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)