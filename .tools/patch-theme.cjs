const fs = require('fs')
const app = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/App.tsx'
let c = fs.readFileSync(app, 'utf8')
if (c.includes('ui.theme')) { console.log('App 已打过补丁'); process.exit(0) }
c = c.replace(
  `  const [主题序号, 设主题序号] = useState(0)`,
  `  const [主题序号, 设主题序号] = useState(0)
  // 从持久化配置恢复主题;设置页切换后同步
  useEffect(() => {
    const 应用 = (名: string) => {
      const i = 主题列表.indexOf(名)
      if (i >= 0) 设主题序号(i)
    }
    api.读取KV().then(kv => { if (kv['ui.theme']) 应用(kv['ui.theme']) }).catch(() => {})
    const on变更 = () => api.读取KV().then(kv => { if (kv['ui.theme']) 应用(kv['ui.theme']) }).catch(() => {})
    window.addEventListener('dockerman:theme', on变更)
    return () => window.removeEventListener('dockerman:theme', on变更)
  }, [])`
)
// 顶栏切主题也持久化
c = c.replace(
  `切主题={() => 设主题序号((主题序号 + 1) % 主题列表.length)}`,
  `切主题={() => {
        const 下一个 = (主题序号 + 1) % 主题列表.length
        设主题序号(下一个)
        void api.写KV('ui.theme', 主题列表[下一个]).catch(() => {})
      }}`
)
// 加 import
c = c.replace(`import { 设置页 } from './pages/设置'`, `import { 设置页 } from './pages/设置'\nimport { api } from './api'`)
fs.writeFileSync(app, c, 'utf8')
console.log('App 完成')

const set = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/设置.tsx'
let s = fs.readFileSync(set, 'utf8')
if (!s.includes("dockerman:theme")) {
  s = s.replace(
    `    void api.写KV('ui.theme', 下一个).catch(() => {})`,
    `    void api.写KV('ui.theme', 下一个).then(() => window.dispatchEvent(new Event('dockerman:theme'))).catch(() => {})
    void api.读取KV().then(kv => { if (kv['ui.theme']) document.documentElement.setAttribute('data-theme', kv['ui.theme']) }).catch(() => {})`
  )
  // 设置页初始主题也从 KV 读
  s = s.replace(
    `    api.读取KV().then(kv => {
      try { 设隐藏侧栏(JSON.parse(kv['sidebar.hidden'] || '{}')) } catch { /* 忽略损坏的配置 */ }
      if (kv['settings.category']) 设分类(kv['settings.category'])
    }).catch(() => {})`,
    `    api.读取KV().then(kv => {
      try { 设隐藏侧栏(JSON.parse(kv['sidebar.hidden'] || '{}')) } catch { /* 忽略损坏的配置 */ }
      if (kv['settings.category']) 设分类(kv['settings.category'])
      if (kv['ui.theme']) { 设主题(kv['ui.theme']); document.documentElement.setAttribute('data-theme', kv['ui.theme']) }
    }).catch(() => {})`
  )
}
fs.writeFileSync(set, s, 'utf8')
console.log('设置页完成')