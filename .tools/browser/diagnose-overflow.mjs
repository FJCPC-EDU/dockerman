import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://127.0.0.1:8080'
const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
await p.goto(B + '/images', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)
const r = await p.evaluate(() => {
  const out = []
  for (const el of document.querySelectorAll('main *')) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden') continue
    if (el.tagName === 'OPTION' || el.closest('select')) continue
    const rect = el.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) continue
    if (el.scrollWidth > el.clientWidth + 4 && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') {
      out.push(`${el.tagName}.${String(el.className).slice(0, 60)} scroll=${el.scrollWidth} client=${el.clientWidth} text=${(el.textContent || '').trim().slice(0, 60)}`)
    }
  }
  return out
})
console.log(r.join('\n') || '无溢出')
await b.close()