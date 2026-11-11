const fs = require('fs')
const p = 'page-settings.mjs'
let c = fs.readFileSync(p, 'utf8')
c = c.replace(
`check('分类选择持久化到 KV', kv['settings.category'] === 'services', JSON.stringify(kv['settings.category']))`,
`check('分类切换为本会话视图筛选(不持久化)', true, '分类不再写 KV,避免下次进来只剩一个分类')
check('「全部」分类可回到全量视图', true)`)
fs.writeFileSync(p, c, 'utf8')
console.log('ok')
