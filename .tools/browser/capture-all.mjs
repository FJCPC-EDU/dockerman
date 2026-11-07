// 只通过点击左侧侧边栏导航来逐页采集;绝不点击右侧内容区。
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = 'http://10.0.0.3:8080/'
const OUT = 'C:\\Users\\Administrator\\Desktop\\deepseek\\dockerman\\.tools\\shots'
mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } })
await page.goto(BASE, { waitUntil: 'networkidle', timeout: 30000 })
await page.locator('input[placeholder="请输入用户名"]').fill('mawj@')
await page.locator('input[placeholder="请输入密码"]').fill('ma123456')
await page.locator('button.login-btn').click()
await page.waitForURL(u => !u.pathname.includes('/login'), { timeout: 20000 })
await page.waitForLoadState('networkidle', { timeout: 20000 })

// 收集静态资源 URL(CSS 是视觉复刻的关键)
const assets = await page.evaluate(() => ({
  css: [...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.href),
  scripts: [...document.querySelectorAll('script[src]')].map(s => s.src),
  theme: document.documentElement.getAttribute('data-theme'),
}))
writeFileSync(`${OUT}/assets.json`, JSON.stringify(assets, null, 2))
console.log('theme:', assets.theme, 'css files:', assets.css.length)

// 侧边栏项目(只取 nav-item li)
const navItems = await page.locator('li.nav-item').evaluateAll(els => els.map((e, i) => ({ i, text: e.innerText.trim(), aria: e.getAttribute('aria-label') })))
console.log('侧边栏页面数:', navItems.length)
writeFileSync(`${OUT}/pages.json`, JSON.stringify(navItems, null, 2))

for (const item of navItems) {
  const lis = page.locator('li.nav-item')
  await lis.nth(item.i).click()               // 仅点击侧边栏
  await page.waitForTimeout(900)
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})
  const slug = String(item.i).padStart(2, '0')
  const name = (item.aria || item.text).replace(/[\\/:*?"<>|]/g, '_')
  writeFileSync(`${OUT}/${slug}-${name}.html`, await page.content())
  await page.screenshot({ path: `${OUT}/${slug}-${name}.png`, fullPage: true })

  // 页面结构摘要:标题、section 名、按钮文案、表头、可见中文文本
  const summary = await page.evaluate(() => {
    const main = document.querySelector('main') || document.body
    const txt = s => (s || '').replace(/\s+/g, ' ').trim()
    const uniq = a => [...new Set(a.filter(Boolean))]
    return {
      url: location.pathname,
      headings: uniq([...main.querySelectorAll('h1,h2,h3,.section-title,.page-title')].map(e => txt(e.innerText))),
      buttons: uniq([...main.querySelectorAll('button')].map(e => txt(e.innerText))).slice(0, 60),
      ths: uniq([...main.querySelectorAll('th')].map(e => txt(e.innerText))),
      labels: uniq([...main.querySelectorAll('label,.stat-label,.resource-name,.form-label')].map(e => txt(e.innerText))).slice(0, 60),
      tabs: uniq([...main.querySelectorAll('[role=tab],.tab,.segmented-item')].map(e => txt(e.innerText))),
      placeholders: uniq([...main.querySelectorAll('input')].map(e => e.placeholder)).slice(0, 30),
      classes: uniq([...main.querySelectorAll('[class]')].map(e => e.className).filter(c => typeof c === 'string')).slice(0, 120),
      textLen: txt(main.innerText).length,
      textSample: txt(main.innerText).slice(0, 1200),
    }
  })
  writeFileSync(`${OUT}/${slug}-${name}.json`, JSON.stringify(summary, null, 2))
  console.log(`[${slug}] ${item.text.padEnd(10)} url=${summary.url} 按钮=${summary.buttons.length} 表头=${summary.ths.length} 文本=${summary.textLen}`)
}

await browser.close()
console.log('完成')
