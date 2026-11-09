// 布局体检:不依赖视觉模型,直接在浏览器里检测常见 UI 缺陷。
import { chromium } from 'playwright-core'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const APP = 'http://127.0.0.1:8080'
const PAGES = ['/', '/navigation', '/appstore', '/tutorials', '/scheduled-tasks', '/compose',
  '/containers', '/images', '/volumes', '/networks', '/ports', '/cleanup', '/settings']

const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } })
let 问题 = 0

for (const p of PAGES) {
  await page.goto(APP + p, { waitUntil: 'networkidle' })
  await page.waitForTimeout(250)
  const r = await page.evaluate(() => {
    const out = { 溢出: [], 裁切: [], 零尺寸: [], 遮挡: [] }
    const 视口宽 = document.documentElement.clientWidth

    for (const el of document.querySelectorAll('main *')) {
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden') continue
      // 折叠中的 <option> 没有布局盒是正常的,跳过
      if (el.tagName === 'OPTION' || el.tagName === 'OPTGROUP' || el.closest('select')) continue
      const rect = el.getBoundingClientRect()
      if (rect.width < 1 || rect.height < 1) {
        if (el.children.length === 0 && (el.textContent || '').trim()) {
          out.零尺寸.push(`${el.tagName}.${el.className} "${el.textContent.trim().slice(0, 20)}"`)
        }
        continue
      }
      // 横向溢出容器(排除有意的 ellipsis 文字截断与多行 line-clamp)
      const 有意截断 = cs.textOverflow === 'ellipsis' || (cs.webkitLineClamp && cs.webkitLineClamp !== 'none')
      if (!有意截断 && el.scrollWidth > el.clientWidth + 4 && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') {
        out.溢出.push(`${el.tagName}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`)
      }
      // 文本被单行裁切(ellipsis 是故意的,排除)
      const 文本 = (el.textContent || '').trim()
      // -webkit-line-clamp 是有意的多行截断,不算缺陷
      if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none') continue
      if (文本 && el.children.length === 0 && el.scrollHeight > el.clientHeight + 4 && cs.overflowY === 'hidden') {
        out.裁切.push(`${el.tagName} "${文本.slice(0, 24)}"`)
      }
      // 超出视口右侧
      if (rect.right > 视口宽 + 2) {
        out.遮挡.push(`${el.tagName}.${String(el.className).slice(0, 30)} right=${Math.round(rect.right)}`)
      }
    }
    return out
  })

  const 条 = []
  if (r.溢出.length) 条.push(`溢出 ${r.溢出.length}`)
  if (r.裁切.length) 条.push(`裁切 ${r.裁切.length}`)
  if (r.零尺寸.length) 条.push(`零尺寸 ${r.零尺寸.length}`)
  if (r.遮挡.length) 条.push(`超出视口 ${r.遮挡.length}`)
  const 状态 = 条.length ? '⚠ ' + 条.join(' / ') : '✓ 正常'
  if (条.length) 问题++
  console.log(`${p.padEnd(18)} ${状态}`)
  for (const k of ['溢出', '裁切', '零尺寸', '遮挡']) {
    r[k].slice(0, 3).forEach(x => console.log(`      ${k}: ${x}`))
  }
}

await browser.close()
console.log(`\n有问题的页面: ${问题}/${PAGES.length}`)
process.exit(问题 ? 1 : 0)