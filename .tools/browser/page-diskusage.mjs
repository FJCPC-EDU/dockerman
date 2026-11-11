// 空间清理页 Docker 存储占用明细:接口分类 + UI 渲染
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))

console.log('\n[空间清理-磁盘占用明细]')
const r = await fetch(B + '/api/system/disk-usage', { signal: AbortSignal.timeout(30000) })
const d = await r.json()
check('接口 200', r.status === 200, String(r.status))
for (const k of ['imagesSize', 'containersSize', 'volumesSize', 'buildCacheSize', 'layersSize', 'reclaimable']) {
  check('含 ' + k, typeof d[k] === 'number', JSON.stringify(d))
}
check('含各类计数', typeof d.imagesCount === 'number' && typeof d.buildCacheCount === 'number', JSON.stringify(d))
check('reclaimable=构建缓存', d.reclaimable === d.buildCacheSize, `${d.reclaimable}/${d.buildCacheSize}`)
check('含来源说明', /system\/df/.test(d.note || ''), d.note)

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
await p.goto(B + '/cleanup', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
const 文本 = await p.locator('.page').innerText()
check('显示「Docker 存储占用明细」', /存储占用明细/.test(文本), 文本.slice(0, 120))
check('显示镜像分类', /镜像/.test(文本))
check('显示构建缓存', /构建缓存/.test(文本))
check('显示可安全回收', /可安全回收/.test(文本))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)