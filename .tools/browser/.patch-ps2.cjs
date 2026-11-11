const fs = require('fs')
const p = 'page-settings.mjs'
let c = fs.readFileSync(p, 'utf8')
// 系统诊断属常规分类:断言前先切回常规
c = c.replace(
`check('显示系统诊断', /系统诊断/.test(文本))`,
`await p.locator('.settings-cats .chip', { hasText: '常规' }).first().click()
await p.waitForTimeout(500)
check('显示系统诊断', /系统诊断/.test(await p.locator('.page').innerText()))`)
fs.writeFileSync(p, c, 'utf8')
console.log('ok')
