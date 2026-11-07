// 只读浏览器抓取:登录后仅点击左侧导航,逐页保存 DOM 结构与计算样式,并截图。
// 严格禁止点击右侧内容区(容器列表项、编排项目、按钮等)。
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = 'http://10.0.0.3:8080/'
const OUT = 'C:\\Users\\Administrator\\Desktop\\deepseek\\dockerman\\.tools\\shots'
mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } })
await page.goto(BASE, { waitUntil: 'networkidle', timeout: 30000 })

// 登录(只填登录表单,属于进入界面的必要操作)
await page.locator('input[placeholder="请输入用户名"]').fill('mawj@')
await page.locator('input[placeholder="请输入密码"]').fill('ma123456')
await page.locator('button.login-btn').click()
await page.waitForURL(u => !u.pathname.includes('/login'), { timeout: 20000 }).catch(() => {})
await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
console.log('登录后 URL:', page.url())
console.log('登录后标题:', await page.title())

// 收集侧边栏导航项(只读取,不点右侧)
const nav = await page.evaluate(() => {
  const out = []
  document.querySelectorAll('a,button, [class*="sidebar"] [class*="item"], [class*="nav"] li').forEach(el => {
    const t = (el.innerText || '').trim()
    const href = el.getAttribute('href') || ''
    if (!t || t.length > 30) return
    const r = el.getBoundingClientRect()
    if (r.x < 300 && r.width > 40 && r.height > 20 && r.height < 100) {
      out.push({ tag: el.tagName, text: t, href, cls: el.className, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) })
    }
  })
  return out
})
console.log('=== 侧边栏候选 ===')
console.log(JSON.stringify(nav, null, 1))
writeFileSync(`${OUT}/nav.json`, JSON.stringify(nav, null, 2))

// 整页结构快照(登录后首页)
writeFileSync(`${OUT}/01-overview.html`, await page.content())
await page.screenshot({ path: `${OUT}/01-overview.png`, fullPage: true })

// 提取关键样式
const styles = await page.evaluate(() => {
  const pick = s => { const e = document.querySelector(s); if (!e) return null; const c = getComputedStyle(e); const r = e.getBoundingClientRect(); return { sel: s, cls: e.className, box: [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)], bg: c.backgroundColor, color: c.color, font: c.fontFamily, size: c.fontSize, radius: c.borderRadius, border: c.border, shadow: c.boxShadow } }
  return ['body','#app','.sidebar','.app-sidebar','.layout','.main-layout','.header','.app-header','.content','.card','.stat-card','.data-table','.toolbar','.btn','button'].map(pick).filter(Boolean)
})
console.log('=== 关键样式 ===')
console.log(JSON.stringify(styles, null, 1))
writeFileSync(`${OUT}/styles.json`, JSON.stringify(styles, null, 2))

await browser.close()
