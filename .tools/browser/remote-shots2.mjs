import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://10.0.0.3:8081'
const OUT = 'C:\\Users\\Administrator\\Desktop\\deepseek\\dockerman\\.tools\\preview-remote'
mkdirSync(OUT, { recursive: true })

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
p.on('dialog', d => d.dismiss())

await p.goto(BASE + '/containers', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)
await p.locator('table.data tbody tr', { hasText: 'dockerman' }).first().click()
await p.waitForTimeout(800)
await p.locator('.detail button', { hasText: '终端' }).click()
await p.waitForTimeout(2500)
await p.locator('.xterm-helper-textarea').click({ force: true })
await p.keyboard.type('uname -a; echo; ls /app; echo; df -h / | tail -1')
await p.keyboard.press('Enter')
await p.waitForTimeout(2500)
await p.screenshot({ path: OUT + '/终端.png' })
console.log('已截图 终端')

// 定时任务页
await p.goto(BASE + '/scheduled-tasks', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
await p.screenshot({ path: OUT + '/定时任务.png', fullPage: true })
console.log('已截图 定时任务')

// 编排页
await p.goto(BASE + '/compose', { waitUntil: 'networkidle' })
await p.waitForTimeout(2000)
await p.screenshot({ path: OUT + '/编排.png', fullPage: true })
console.log('已截图 编排')

await b.close()