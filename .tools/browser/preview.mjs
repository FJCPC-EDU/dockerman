// 本地预览截图:逐页点击左侧导航,截图保存到 .tools/preview/。
// 不点击右侧内容区任何元素。
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const OUT = 'C:\\Users\\Administrator\\Desktop\\deepseek\\dockerman\\.tools\\preview'
mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } })
const errs = []
page.on('pageerror', e => errs.push(e.message))
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'networkidle', timeout: 30000 })

const items = await page.locator('li.nav-item').evaluateAll(els => els.map((e, i) => ({ i, text: e.innerText.trim(), aria: e.getAttribute('aria-label') })))
console.log('侧边栏页面数:', items.length)
const report = []
for (const it of items) {
  await page.locator('li.nav-item').nth(it.i).click()
  await page.waitForTimeout(350)
  const slug = String(it.i).padStart(2, '0')
  const name = (it.aria || it.text).replace(/[\\/:*?"<>|]/g, '_')
  await page.screenshot({ path: `${OUT}/${slug}-${name}.png`, fullPage: true })
  const info = await page.evaluate(() => {
    const m = document.querySelector('main') || document.body
    const t = s => (s || '').replace(/\s+/g, ' ').trim()
    return {
      url: location.pathname,
      headings: [...new Set([...m.querySelectorAll('h1,h2,h3,.section-title,.page-title')].map(e => t(e.innerText)))].slice(0, 20),
      buttons: [...new Set([...m.querySelectorAll('button')].map(e => t(e.innerText)))].filter(Boolean).slice(0, 30),
      textLen: t(m.innerText).length,
      textSample: t(m.innerText).slice(0, 300),
    }
  })
  report.push({ page: it.text, ...info })
  console.log(`[${slug}] ${it.text.padEnd(10)} url=${info.url} 文本=${info.textLen} 按钮=${info.buttons.length}`)
}
// 设置页(顶栏齿轮)
await page.locator('.header-right button[title="设置"]').click()
await page.waitForTimeout(300)
await page.screenshot({ path: `${OUT}/12-设置.png`, fullPage: true })
report.push({ page: '设置', url: await page.evaluate(() => location.pathname) })
writeFileSync(`${OUT}/report.json`, JSON.stringify({ errors: errs, report }, null, 2))
console.log('JS 错误数:', errs.length, errs.slice(0, 5))
await browser.close()
