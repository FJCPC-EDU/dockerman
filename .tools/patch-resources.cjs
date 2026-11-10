const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/仪表盘.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('设资源')) { console.log('已打过补丁'); process.exit(0) }

c = c.replace(`import { 快捷入口, 系统资源 } from '../data'`, `import { 快捷入口 } from '../data'`)
// 状态
c = c.replace(
  `  const [事件列表, 设事件列表] = useState<{ id: number; type: string; message: string; time: string }[]>([])`,
  `  const [事件列表, 设事件列表] = useState<{ id: number; type: string; message: string; time: string }[]>([])
  const [资源, 设资源] = useState<{
    cpuPct: number; memUsed: number; memLimit: number; memPct: number
    diskUsed: number; diskTotal: number; diskPct: number; note: string
  } | null>(null)`
)
// 刷新拉资源
c = c.replace(
  `    api.系统事件().then(设事件列表).catch(() => {})`,
  `    api.系统事件().then(设事件列表).catch(() => {})
    api.系统资源().then(r => 设资源({
      cpuPct: r.cpuPct, memUsed: r.memUsed, memLimit: r.memLimit, memPct: r.memPct,
      diskUsed: r.diskUsed, diskTotal: r.diskTotal, diskPct: r.diskPct, note: r.note,
    })).catch(() => {})`
)

// 渲染:替换整个 res-panel 内容
const 旧 = `        <div className="res-panel">
          {系统资源.map(r => {
            const 百分比 = r.名称 === '内存' && 实时
              ? Math.round((1 - (实时.memory / (31.13 * 1024 ** 3))) * 100)
              : r.百分比
            return <div className="res-item" key={r.名称}>
              <div className="res-top">
                <div className="res-left">
                  <div className={\`res-icon tone-\${r.名称 === 'CPU' ? 'cyan' : 'green'}\`}><图标 名={r.图标} 尺寸={15} /></div>
                  <span className="res-name">{r.名称}</span>
                </div>
                <span className={\`res-pct \${百分比 > 70 ? 'warn' : 'ok'}\`}>{百分比}%</span>
              </div>
              <div className="bar"><div className={\`bar-fill \${百分比 > 70 ? 'warn' : ''}\`} style={{ width: \`\${Math.min(100, 百分比)}%\` }} /></div>
              <div className="res-meta">
                <span>已用: {r.名称 === '内存' && 实时 ? 格式化大小(实时.memory) : r.已用}</span>
                <span>总量: {r.总量}</span>
              </div>
            </div>
          })}
        </div>`
if (!c.includes(旧)) { console.log('未找到 res-panel 块'); process.exit(1) }
const 新 = `        <div className="res-panel">
          {([
            { 名称: 'CPU', 图标: 'CPU', 百分比: 资源?.cpuPct ?? 0, 已用: 资源 ? 资源.cpuPct.toFixed(1) + '%' : '—', 总量: 资源 ? (资源 as unknown as { cpus?: number }).cpus ? (资源 as unknown as { cpus: number }).cpus + ' 核' : '多核' : '—' },
            { 名称: '内存', 图标: '内存', 百分比: 资源?.memPct ?? 0, 已用: 资源 ? 格式化大小(资源.memUsed) : '—', 总量: 资源 ? 格式化大小(资源.memLimit) : '—' },
            { 名称: '磁盘', 图标: '磁盘', 百分比: 资源?.diskPct ?? 0, 已用: 资源 ? 格式化大小(资源.diskUsed) : '—', 总量: 资源 ? 格式化大小(资源.diskTotal) : '—' },
          ] as { 名称: string; 图标: string; 百分比: number; 已用: string; 总量: string }[]).map(r => {
            const 百分比 = Math.round(r.百分比)
            return <div className="res-item" key={r.名称}>
              <div className="res-top">
                <div className="res-left">
                  <div className={\`res-icon tone-\${r.名称 === 'CPU' ? 'cyan' : 'green'}\`}><图标 名={r.图标} 尺寸={15} /></div>
                  <span className="res-name">{r.名称}</span>
                </div>
                <span className={\`res-pct \${百分比 > 70 ? 'warn' : 'ok'}\`}>{百分比}%</span>
              </div>
              <div className="bar"><div className={\`bar-fill \${百分比 > 70 ? 'warn' : ''}\`} style={{ width: \`\${Math.min(100, 百分比)}%\` }} /></div>
              <div className="res-meta">
                <span>已用: {r.已用}</span>
                <span>总量: {r.总量}</span>
              </div>
            </div>
          })}
        </div>`
c = c.replace(旧, 新)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')