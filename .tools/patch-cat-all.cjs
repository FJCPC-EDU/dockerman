const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/设置.tsx'
let c = fs.readFileSync(p, 'utf8')

// 1. 增加「全部」分类（默认），避免一进设置页就只看到一个分类
c = c.replace(
`  const [分类, 设分类] = useState('general')`,
`  const [分类, 设分类] = useState('all')`)
c = c.replace(
`      if (kv['settings.category']) 设分类(kv['settings.category'])`,
`      const 存 = kv['settings.category']
      if (存 && ['all', 'general', 'deployment', 'services', 'notifications'].includes(存)) 设分类(存)`)

// 2. 筛选函数支持 all
c = c.replace(
`  function 显(分类键: string, 关键词: string): boolean {
    if (分类 !== 分类键) return false`,
`  function 显(分类键: string, 关键词: string): boolean {
    if (分类 !== 'all' && 分类 !== 分类键) return false`)

// 3. 分类按钮加「全部」
c = c.replace(
`      {[{ k: 'general', 名: '常规' },`,
`      {[{ k: 'all', 名: '全部' }, { k: 'general', 名: '常规' },`)
fs.writeFileSync(p, c, 'utf8')
console.log('已加「全部」分类并默认显示全部卡片')
