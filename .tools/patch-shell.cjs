const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/Shell.tsx'
let c = fs.readFileSync(p, 'utf8')

const 旧 = `  const [在线, 设在线] = useState<boolean | null>(null)
  useEffect(() => { api.健康().then(h => 设在线(h.ok)).catch(() => 设在线(false)) }, [])`
if (!c.includes(旧)) { console.log('锚未找到'); process.exit(1) }
c = c.replace(旧, `  const [在线, 设在线] = useState<boolean | null>(null)
  const [隐藏, 设隐藏] = useState<Record<string, boolean>>({})
  useEffect(() => {
    api.健康().then(h => 设在线(h.ok)).catch(() => 设在线(false))
    const 读隐藏 = () => api.读取KV().then(kv => {
      try { 设隐藏(JSON.parse(kv['sidebar.hidden'] || '{}')) } catch { /* 忽略损坏的配置 */ }
    }).catch(() => {})
    读隐藏()
    window.addEventListener('dockerman:kv', 读隐藏)
    return () => window.removeEventListener('dockerman:kv', 读隐藏)
  }, [])`)

// 过滤导航项:隐藏键存的是路径片段
const 旧2 = `           {导航.filter(n => n.分组 === g).map(n => <li key={n.路径}`
c = c.replace(旧2, `           {导航.filter(n => n.分组 === g && !隐藏[n.路径.replace(/^\\//, '')]).map(n => <li key={n.路径}`)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')