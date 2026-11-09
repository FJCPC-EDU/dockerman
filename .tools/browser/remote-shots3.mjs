import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const BASE = process.argv[2] || 'http://10.0.0.3:8081'
const OUT = 'C:\\Users\\Administrator\\Desktop\\deepseek\\dockerman\\.tools\\preview-remote'
mkdirSync(OUT, { recursive: true })

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const p = await b.newPage({ viewport: { width: 1600, height: 950 } })
p.on('dialog', d => d.dismiss())

// 镜像页:点检测更新,等结果
await p.goto(BASE + '/images', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)
await p.getByRole('button', { name: /检测更新/ }).click()
await p.waitForTimeout(12000)
await p.screenshot({ path: OUT + '/镜像-可更新.png', fullPage: true })
const 提示 = await p.locator('.notice').first().innerText().catch(() => '')
console.log('检测提示:', 提示)
const 可更新行 = await p.locator('table.data tbody tr', { hasText: '可更新' }).count()
console.log('可更新行数:', 可更新行)

// 教程页
await p.goto(BASE + '/tutorials', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)
await p.screenshot({ path: OUT + '/教程.png', fullPage: true })

// 数据卷页(看批量与复制)
await p.goto(BASE + '/volumes', { waitUntil: 'networkidle' })
await p.waitForTimeout(1200)
await p.screenshot({ path: OUT + '/数据卷.png', fullPage: true })

await b.close()
console.log('截图完成')