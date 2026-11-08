// 抓取远端实例关键页面截图
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'

const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://10.0.0.3:8081'
const OUT = 'C:\\Users\\Administrator\\Desktop\\deepseek\\dockerman\\.tools\\preview-remote'
mkdirSync(OUT, { recursive: true })

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })

const 页面 = [
  ['/', '仪表盘'], ['/navigation', '导航页'], ['/appstore', '应用商店'],
  ['/compose', '编排'], ['/containers', '容器'], ['/images', '镜像'],
  ['/ports', '端口'], ['/cleanup', '空间清理'], ['/settings', '设置'],
]
for (const [path, 名] of 页面) {
  await p.goto(BASE + path, { waitUntil: 'networkidle' })
  await p.waitForTimeout(2000)
  await p.screenshot({ path: `${OUT}/${名}.png`, fullPage: true })
  console.log('已截图', 名)
}
await b.close()