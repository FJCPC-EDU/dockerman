// GHCR 加速:配置校验/预览 + 拉取改写 + 打回原始标签 + 维护弹窗 UI
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(30000),
}).then(async r => {
  const t = await r.text()
  let d = null
  try { d = JSON.parse(t) } catch { /* NDJSON 流保留为文本 */ }
  return { s: r.status, d, t }
})
const 关闭加速 = () => j('PUT', '/api/images/ghcr-acceleration', { enabled: false, mirror: '' })

console.log('\n[镜像-GHCR 加速]')
await 关闭加速()
let r = await j('GET', '/api/ai/connections') // 连通性占位,确保服务活着
check('服务可达', r.s === 200, String(r.s))
r = await j('GET', '/api/images/ghcr-acceleration')
check('初始关闭', r.d?.enabled === false && r.d?.mirror === '', JSON.stringify(r.d))
check('关闭时预览不改写', r.d?.resolvePreview?.after === 'ghcr.io/owner/app:latest', JSON.stringify(r.d?.resolvePreview))

// 非法配置逐个拒绝
for (const [bad, 说明] of [
  [{ enabled: true, mirror: '' }, '启用但空地址'],
  [{ enabled: true, mirror: 'http://mirror.example.com' }, '非 HTTPS'],
  [{ enabled: true, mirror: 'https://ghcr.io' }, '官方源'],
  [{ enabled: true, mirror: 'https://m.example.com/path' }, '含仓库路径'],
  [{ enabled: true, mirror: 'https://u:p@m.example.com' }, '含凭证'],
]) {
  const x = await j('PUT', '/api/images/ghcr-acceleration', bad)
  check('拒绝: ' + 说明, x.s === 400, String(x.s) + ' ' + JSON.stringify(x.d))
}

// 合法配置
r = await j('PUT', '/api/images/ghcr-acceleration', { enabled: true, mirror: 'https://ghcr.mirror.example.com/' })
check('保存合法配置', r.s === 200 && r.d?.mirror === 'https://ghcr.mirror.example.com', JSON.stringify(r.d))
r = await j('GET', '/api/images/ghcr-acceleration')
check('预览改写为镜像源', /ghcr\.mirror\.example\.com\/owner\/app:latest/.test(r.d?.resolvePreview?.after || ''), JSON.stringify(r.d?.resolvePreview))

// 拉取 ghcr.io 镜像(唯一名,避免与历史残留混淆)
const 唯一 = 'ghcr.io/e2e-ghcr-' + Date.now() + '/app:v1'
const 期望源 = 唯一.replace('ghcr.io/', 'ghcr.mirror.example.com/')
r = await j('POST', '/api/images/pull', { image: 唯一 })
check('拉取返回 200', r.s === 200, String(r.s))
check('流中显示改写', /GHCR 加速/.test(r.t) && r.t.includes(期望源), r.t.slice(0, 120))
const imgs = await (await j('GET', '/api/images')).d
// 按本次的精确引用名查找,避免命中历史累积的旧测试镜像
const 命中 = (imgs || []).find(i => (i.RepoTags || []).includes(期望源))
check('拉取到镜像', !!命中, JSON.stringify((imgs || []).filter(i => (i.RepoTags || []).some(t => t.includes('e2e-ghcr-'))).slice(-2).map(i => i.RepoTags)))
check('保留镜像源标签', (命中?.RepoTags || []).includes(期望源), JSON.stringify(命中?.RepoTags))
check('打回原始 ghcr.io 标签', (命中?.RepoTags || []).includes(唯一), JSON.stringify(命中?.RepoTags))

// 前端 UI
await 关闭加速()
const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())
await p.goto(B + '/', { waitUntil: 'networkidle' })
await p.waitForTimeout(900)
await p.getByRole('button', { name: /镜像拉取维护/ }).click()
await p.waitForTimeout(600)
const modal = p.locator('.modal')
check('维护弹窗打开', await modal.isVisible())
const 文本 = await modal.innerText()
check('有 GHCR 加速区块', /GHCR 加速/.test(文本))
const 源输入 = modal.locator('input[aria-label="GHCR 加速源"]')
check('有加速源输入框', await 源输入.isVisible())
// 勾选启用 + 填源 + 保存
const 复选框 = modal.locator('.setting-row input[type=checkbox]').first()
await 复选框.check()
await 源输入.fill('https://ghcr.mirror.example.com')
await modal.getByRole('button', { name: /保存 GHCR 设置/ }).click()
await p.waitForTimeout(800)
const 保存后 = await modal.innerText()
check('保存后显示改写预览', /改写预览/.test(保存后) && /ghcr\.mirror\.example\.com/.test(保存后), 保存后.slice(-160))
r = await j('GET', '/api/images/ghcr-acceleration')
check('后端确已启用', r.d?.enabled === true && r.d?.mirror === 'https://ghcr.mirror.example.com', JSON.stringify(r.d))
check('无 JS 错误', errs.length === 0, errs.slice(0, 2).join(' | '))

await 关闭加速()
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)