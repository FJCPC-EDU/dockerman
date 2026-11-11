const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/设置.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('系统信息')) { console.log('已打过补丁'); process.exit(0) }

// 状态
c = c.replace(
  `  const [内网地址, 设内网地址] = useState<string[]>([])`,
  `  const [内网地址, 设内网地址] = useState<string[]>([])
  const [系统信息, 设系统信息] = useState<{
    serverVersion: string; apiVersion: string; engineVersion: string; os: string; arch: string
    driver: string; operatingSystem: string; ncpu: number; memTotal: number
    containers: number; running: number; images: number; projectRoot: string
  } | null>(null)`
)
// 载入
c = c.replace(
  `    api.内网地址().then(r => 设内网地址(r.addresses || [])).catch(() => {})`,
  `    api.内网地址().then(r => 设内网地址(r.addresses || [])).catch(() => {})
    api.系统信息().then(设系统信息).catch(() => {})`
)
// 关于卡片
const 旧 = `<section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>关于</h2>
          <div className="setting-row"><div className="setting-label">名称</div><div className="setting-hint">Dockerman</div></div>
          <div className="setting-row"><div className="setting-label">后端</div><div className="setting-hint">Go</div></div>
          <div className="setting-row"><div className="setting-label">前端</div><div className="setting-hint">TypeScript + React</div></div>
          <div className="setting-row"><div className="setting-label">界面语言</div><div className="setting-hint">简体中文</div></div>
        </section>`
const 新 = `<section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>关于与系统信息</h2>
          <div className="setting-row"><div className="setting-label">名称</div><div className="setting-hint">Dockerman</div></div>
          <div className="setting-row"><div className="setting-label">后端 / 前端</div><div className="setting-hint">Go · TypeScript + React</div></div>
          <div className="setting-row"><div className="setting-label">界面语言</div><div className="setting-hint">简体中文</div></div>
          {系统信息 ? <>
            <div className="setting-row"><div className="setting-label">Docker 引擎</div><div className="setting-hint mono">{系统信息.serverVersion || 系统信息.engineVersion || '-'}</div></div>
            <div className="setting-row"><div className="setting-label">API 版本</div><div className="setting-hint mono">{系统信息.apiVersion || '-'}</div></div>
            <div className="setting-row"><div className="setting-label">操作系统</div><div className="setting-hint">{系统信息.operatingSystem || 系统信息.os || '-'} ({系统信息.arch})</div></div>
            <div className="setting-row"><div className="setting-label">存储驱动</div><div className="setting-hint mono">{系统信息.driver || '-'}</div></div>
            <div className="setting-row"><div className="setting-label">CPU / 内存</div><div className="setting-hint">{系统信息.ncpu} 核 · {(系统信息.memTotal / 1024 ** 3).toFixed(1)} GB</div></div>
            <div className="setting-row"><div className="setting-label">容器 / 镜像</div><div className="setting-hint">{系统信息.containers} 个(运行 {系统信息.running}) · {系统信息.images} 个镜像</div></div>
          </> : <div className="setting-hint">正在读取引擎信息…</div>}
        </section>`
if (!c.includes(旧)) { console.log('未找到关于卡片'); process.exit(1) }
c = c.replace(旧, 新)
fs.writeFileSync(p, c, 'utf8')
console.log('完成')