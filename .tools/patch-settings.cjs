const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/设置.tsx'
let c = fs.readFileSync(p, 'utf8')

// 1) 状态:分类 + KV + 教程源 + 搜索
c = c.replace(
  `  const [更新中, 设更新中] = useState(false)\n`,
  `  const [更新中, 设更新中] = useState(false)
  const [分类, 设分类] = useState('general')
  const [搜索, 设搜索] = useState('')
  const [教程源, 设教程源] = useState('')
  const [隐藏侧栏, 设隐藏侧栏] = useState<Record<string, boolean>>({})
  const [引擎信息, 设引擎信息] = useState<{ apiVersion: string; engine: string; projectRoot: string; dataDir?: string } | null>(null)
`)
// 2) useEffect 载入
c = c.replace(
  `    api.自更新信息().then(设更新信息).catch(() => {})
  }, [])`,
  `    api.自更新信息().then(设更新信息).catch(() => {})
    api.教程列表().then(r => 设教程源(r.source || '')).catch(() => {})
    api.读取KV().then(kv => {
      try { 设隐藏侧栏(JSON.parse(kv['sidebar.hidden'] || '{}')) } catch { /* 忽略损坏的配置 */ }
      if (kv['settings.category']) 设分类(kv['settings.category'])
    }).catch(() => {})
  }, [])`)
// 3) 函数:切换分类持久化 / 保存教程源 / 切侧栏
c = c.replace(
  `  async function 保存() {`,
  `  function 切分类(key: string) {
    设分类(key)
    void api.写KV('settings.category', key).catch(() => {})
  }

  async function 保存教程源() {
    设错误(''); 设消息('')
    try {
      await api.保存教程源(教程源.trim())
      设消息('教程源已保存')
    } catch (e) { 设错误((e as Error).message) }
  }

  async function 切侧栏(key: string) {
    const 新 = { ...隐藏侧栏, [key]: !隐藏侧栏[key] }
    设隐藏侧栏(新)
    await api.写KV('sidebar.hidden', JSON.stringify(新))
  }

  async function 保存() {`)

// 4) 在 return 里最前面加分类导航(找到第一个 <div className="page">)
const 锚 = `  return <div className="page">`
if (!c.includes('settings-cats')) {
  c = c.replace(锚, 锚 + `
    <div className="settings-cats">
      {[{ k: 'general', 名: '常规' }, { k: 'deployment', 名: '部署' }, { k: 'services', 名: '服务' }, { k: 'notifications', 名: '通知' }].map(x =>
        <button key={x.k} className={\`chip \${分类 === x.k ? 'chip-green' : 'chip-gray'}\`}
          style={{ cursor: 'pointer', border: 0 }} onClick={() => 切分类(x.k)}>{x.名}</button>)}
      <input className="input" style={{ width: 180, height: 28, marginLeft: 'auto' }}
        value={搜索} onChange={e => 设搜索(e.target.value)} placeholder="搜索设置项..." />
    </div>`)
  console.log('已插入分类导航')
}

fs.writeFileSync(p, c, 'utf8')
console.log('完成')