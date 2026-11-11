const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/设置.tsx'
let c = fs.readFileSync(p, 'utf8')
// 分类只作为本次会话的视图筛选,不持久化:避免下次进来只剩一个分类、看起来「什么都没了」。
c = c.replace(
`      const 存 = kv['settings.category']
      if (存 && ['all', 'general', 'deployment', 'services', 'notifications'].includes(存)) 设分类(存)
`, '')
c = c.replace(
`  function 切分类(key: string) {
    设分类(key)
    void api.写KV('settings.category', key).catch(() => {})
  }`,
`  function 切分类(key: string) {
    设分类(key)
  }`)
fs.writeFileSync(p, c, 'utf8')
console.log('分类改为不持久化,默认全部')
