const fs = require('fs')
const R = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/'
let n = 0
const 改 = (文件, 对) => {
  const p = R + 文件
  let c = fs.readFileSync(p, 'utf8')
  for (const [旧, 新] of 对) {
    if (!c.includes(旧)) { console.log('!! 未找到', 文件, JSON.stringify(旧.slice(0, 45))); continue }
    c = c.replace(旧, 新); n++
  }
  fs.writeFileSync(p, c, 'utf8')
}

改('App.tsx', [
  [`import { 教程页 } from './pages/教程'\n`, ''],
  [`    case '/tutorials': 内容 = <教程页 />; break\n`, ''],
])

改('Shell.tsx', [[
`    <div className="sidebar-footer">
      <div className="footer-card">
        <div className="footer-row"><span className={\`status-dot \${在线 ? 'is-success' : 'is-warning'}\`} /><span>{在线 === null ? '检测引擎…' : 在线 ? '商城 CDN' : '引擎未连接'}</span></div>
        {!折叠 && <div className="edition-line">本地版</div>}
      </div>
    </div>
`, '']])

改('pages/设置.tsx', [
  [`  const [教程源, 设教程源] = useState('')\n`, ''],
  [`    api.教程列表().then(r => 设教程源(r.source || '')).catch(() => {})\n`, ''],
  [`  async function 保存教程源() {
    设错误(''); 设消息('')
    try {
      await api.保存教程源(教程源.trim())
      设消息('教程源已保存')
    } catch (e) { 设错误((e as Error).message) }
  }

`, ''],
  [`          <div className="setting-row"><div><div className="setting-label">教程 RSS 源</div>
            <div className="setting-hint">教程页会从这里拉取文章(RSS 2.0 / Atom)</div></div></div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <input className="input" style={{ flex: 1 }} value={教程源} onChange={e => 设教程源(e.target.value)}
              placeholder="https://example.com/feed.xml" />
            <button className="btn btn-primary" onClick={保存教程源}>保存</button>
          </div>
`, ''],
  [`[{ k: 'tutorials', 名: '教程' }, { k: 'navigation', 名: '导航页' }, { k: 'ports', 名: '端口' }]`,
   `[{ k: 'navigation', 名: '导航页' }, { k: 'ports', 名: '端口' }]`],
])

console.log('完成替换', n, '处')