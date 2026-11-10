// 设置页部署默认值:表单保存 + 与端口范围联动 + UI
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const w = (k, v) => fetch(B + '/api/settings/kv/' + encodeURIComponent(k), {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: v }), signal: AbortSignal.timeout(30000),
})
const g = () => fetch(B + '/api/settings/kv', { signal: AbortSignal.timeout(30000) }).then(r => r.json())

console.log('\n[设置-部署默认值]')
// 初始状态
await w('ports.range', JSON.stringify({ start: 0, end: 65535 }))
await w('deployment.defaults', JSON.stringify({
  puid: 0, pgid: 0, timezone: 'Asia/Shanghai', mediaPath: '', photoPath: '', musicPath: '', comicPath: '', novelPath: '',
  allowHost: false, autoPorts: false, portStart: 55500, portEnd: 56000,
}))

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
check('有「部署默认值」分区', /部署默认值/.test(await p.locator('.page').innerText()))

// 定位分区
const 分区 = p.locator('.setting-card', { hasText: '部署默认值' }).first()
check('PUID 输入框存在', await 分区.getByLabel('默认 PUID').count() >= 1 || await 分区.locator('input[type=number]').count() >= 3)

// 填 PUID=1000, 时区, 端口范围
const 数字框 = 分区.locator('input[type=number]')
await 数字框.nth(0).fill('1000')               // PUID
await 数字框.nth(2).fill('61000')              // 端口起点
await 数字框.nth(3).fill('61100')              // 端口终点
await 分区.getByRole('button', { name: /保存部署默认值/ }).click()
await p.waitForTimeout(1000)
let kv = await g()
const 默认 = JSON.parse(kv['deployment.defaults'] || '{}')
check('PUID 已保存', 默认.puid === 1000, JSON.stringify(默认))
check('端口范围已保存到默认值', 默认.portStart === 61000 && 默认.portEnd === 61100, JSON.stringify([默认.portStart, 默认.portEnd]))
const 范围 = JSON.parse(kv['ports.range'] || '{}')
check('联动写 ports.range', 范围.start === 61000 && 范围.end === 61100, JSON.stringify(范围))

// 端口分配接口应吃到新范围
const 分配 = await (await fetch(B + '/api/ports/allocate', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ count: 2, proto: 'tcp', reservedBy: 'e2e-dd', dryRun: true }),
})).json()
check('端口分配吃到新范围', (分配.ports || [])[0] >= 61000, JSON.stringify(分配.ports))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))

// 重置
await 分区.getByRole('button', { name: /重置/ }).click()
await p.waitForTimeout(800)
kv = await g()
const 重置范围 = JSON.parse(kv['ports.range'] || '{}')
check('重置恢复 0-65535', 重置范围.start === 0 && 重置范围.end === 65535, JSON.stringify(重置范围))

await w('deployment.defaults', JSON.stringify({
  puid: 0, pgid: 0, timezone: 'Asia/Shanghai', mediaPath: '', photoPath: '', musicPath: '', comicPath: '', novelPath: '',
  allowHost: false, autoPorts: false, portStart: 55500, portEnd: 56000,
}))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)