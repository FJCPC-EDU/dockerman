// 系统诊断包导出:内容安全 + 设置页按钮
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

console.log('\n[系统诊断]')
const r = await fetch(B + '/api/system/diagnostics')
check('接口返回 200', r.status === 200, String(r.status))
check('以附件下载', (r.headers.get('content-disposition') || '').includes('attachment'))
const text = await r.text()
const j = JSON.parse(text)
check('含 manifest/版本', !!j.manifest?.goVersion, JSON.stringify(j.manifest).slice(0, 80))
check('含资源数量统计', typeof j.counts?.containers === 'number', JSON.stringify(j.counts))
check('含引擎信息', !!j.docker)
check('含近期任务', Array.isArray(j.recentTasks))
check('不含密钥/Token', !/ghp_|password|secret|token/i.test(text))
check('不含 compose 内容', !text.includes('services:'))
check('不含容器日志', !text.includes('服务已启动'))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1000)
check('设置页有「导出诊断包」按钮', await p.getByRole('button', { name: /导出诊断包/ }).isVisible())
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)