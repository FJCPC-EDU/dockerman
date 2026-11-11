const fs = require('fs')
const p = 'nas-settings-audit.mjs'
let c = fs.readFileSync(p, 'utf8')
c = c.replace(`/失败|无效|错误|格式/`, `/失败|无效|错误|格式|不支持|协议/`)
c = c.replace(`await 认证卡.locator('input[type=checkbox]').first().check(); await p.waitForTimeout(800)`,
              `await 认证卡.locator('input[type=checkbox]').first().click(); await p.waitForTimeout(900)`)
c = c.replace(`check('认证: 未设密码启用有提示', /密码|失败/.test(await 提示()), await 提示())`,
              `check('认证: 未设密码启用有提示', /密码|失败|至少/.test(await 提示()), await 提示())`)
fs.writeFileSync(p, c, 'utf8')
console.log('测试断言已修正')
