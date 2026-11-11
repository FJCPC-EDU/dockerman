// 设置页真实系统信息(对齐原项目 /system/info):接口字段 + UI 渲染
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

console.log('\n[设置-真实系统信息]')
const r = await fetch(B + '/api/system/info', { signal: AbortSignal.timeout(30000) })
const d = await r.json()
check('接口 200', r.status === 200, String(r.status))
for (const k of ['serverVersion', 'apiVersion', 'os', 'arch', 'driver', 'ncpu', 'memTotal', 'containers', 'running', 'images', 'projectRoot']) {
  check('含 ' + k, d[k] !== undefined && d[k] !== '', `${k}=${JSON.stringify(d[k])}`)
}
check('CPU 核数为正', d.ncpu > 0, String(d.ncpu))
check('内存为正', d.memTotal > 0, String(d.memTotal))
check('容器数≥运行数', d.containers >= d.running, `${d.containers}/${d.running}`)

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
const 文本 = await p.locator('.page').innerText()
check('显示「关于与系统信息」', /关于与系统信息/.test(文本))
check('显示 Docker 引擎版本', /Docker 引擎/.test(文本) && 文本.includes(d.serverVersion || d.engineVersion), (d.serverVersion || '').slice(0, 20))
check('显示存储驱动', /存储驱动/.test(文本))
check('显示 CPU / 内存', /CPU \/ 内存/.test(文本) && /核/.test(文本))
check('显示容器 / 镜像', /容器 \/ 镜像/.test(文本))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)