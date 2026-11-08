import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://127.0.0.1:8080'

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })

for (const path of ['/appstore', '/ports']) {
  await p.goto(BASE + path, { waitUntil: 'networkidle' })
  await p.waitForTimeout(1500)
  const r = await p.evaluate(() => {
    const out = { overflow: [], clipped: [] }
    for (const el of document.querySelectorAll('main *')) {
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden') continue
      if (el.tagName === 'OPTION' || el.closest('select')) continue
      const rect = el.getBoundingClientRect()
      if (rect.width < 1 || rect.height < 1) continue
      if (el.scrollWidth > el.clientWidth + 4 && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') {
        out.overflow.push(`${el.tagName}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`)
      }
      const t = (el.textContent || '').trim()
      if (t && el.children.length === 0 && el.scrollHeight > el.clientHeight + 4 && cs.overflowY === 'hidden') {
        out.clipped.push(`${el.tagName} "${t.slice(0, 30)}" ${el.scrollHeight}>${el.clientHeight}`)
      }
    }
    return out
  })
  console.log(path, JSON.stringify(r, null, 1))
}
await b.close()