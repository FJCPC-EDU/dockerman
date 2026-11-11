const fs = require('fs')
const p = 'page-settings.mjs'
let c = fs.readFileSync(p, 'utf8')
c = c.replace(
`check('显示服务配置卡', /侧边栏显隐/.test(文本))
check('显示版本更新卡', /版本更新|当前版本/.test(文本))`,
`const 切 = async (名) => { await p.locator('.settings-cats .chip', { hasText: 名 }).first().click(); await p.waitForTimeout(500) }
await 切('服务')
check('显示服务配置卡', /侧边栏显隐/.test(await p.locator('.page').innerText()))
await 切('部署')
check('显示版本更新卡', /版本更新|当前版本/.test(await p.locator('.page').innerText()))`)
fs.writeFileSync(p, c, 'utf8')
console.log('已对齐分类显示')
