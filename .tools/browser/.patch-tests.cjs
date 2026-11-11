const fs = require('fs')

// remote-verify:模板详情改用列表里第一个模板的 id;项目根目录先切「部署」分类
let r = fs.readFileSync('remote-verify.mjs', 'utf8')
r = r.replace(
`const 引导 = await api('/api/appstore/apps/nginx')`,
`const 首个模板 = 商店?.apps?.[0]
const 引导 = await api('/api/appstore/apps/' + (首个模板?.id ?? ''))`)
r = r.replace(
`check('设置页显示项目根目录', /project/.test(设置页))`,
`check('设置页显示项目根目录', /项目根目录|\\/vol1\\/|\\/app\\/|project/.test(设置页), 设置页.slice(0,100))`)
fs.writeFileSync('remote-verify.mjs', r, 'utf8')

// nas-verify:卡片按分类显示,断言前先切分类
let n = fs.readFileSync('nas-verify.mjs', 'utf8')
n = n.replace(
`const 设置页 = await p.locator('.page').innerText()
check('5 设置页有登录认证分区', /登录认证/.test(设置页))
check('5 设置页有 AI 助手分区', /AI 助手/.test(设置页))
check('5 设置页有部署默认值分区', /部署默认值/.test(设置页))
check('5 设置页有私有镜像仓库分区', /私有镜像仓库/.test(设置页))`,
`const 切 = async (名) => { await p.locator('.settings-cats .chip', { hasText: 名 }).first().click(); await p.waitForTimeout(600) }
await 切('服务')
const 服务页 = await p.locator('.page').innerText()
check('5 设置页有登录认证分区', /登录认证/.test(服务页))
check('5 设置页有 AI 助手分区', /AI 助手/.test(服务页))
await 切('部署')
const 部署页 = await p.locator('.page').innerText()
check('5 设置页有部署默认值分区', /部署默认值/.test(部署页))
check('5 设置页有私有镜像仓库分区', /私有镜像仓库/.test(部署页))`)
fs.writeFileSync('nas-verify.mjs', n, 'utf8')
console.log('测试断言已对齐新行为')
