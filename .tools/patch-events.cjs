const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/仪表盘.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('设事件列表')) { console.log('已打过补丁'); process.exit(0) }

// 移除硬编码导入
c = c.replace(`import { 快捷入口, 系统资源, 系统事件 } from '../data'`, `import { 快捷入口, 系统资源 } from '../data'`)
// 状态
c = c.replace(
  `  const [历史载入, 设历史载入] = useState(false)`,
  `  const [历史载入, 设历史载入] = useState(false)
  const [事件列表, 设事件列表] = useState<{ id: number; type: string; message: string; time: string }[]>([])`
)
// 刷新同时拉事件
c = c.replace(
  `  const 刷新 = () => api.总览().then(设实时).catch(e => 设错误(e.message))
  useEffect(() => { 刷新() }, [])`,
  `  const 刷新 = () => {
    api.总览().then(设实时).catch(e => 设错误(e.message))
    api.系统事件().then(设事件列表).catch(() => {})
  }
  useEffect(() => { 刷新() }, [])`
)
// 渲染:替换 系统事件.map 整块
const 旧 = `          {系统事件.map((e, i) => <div className="event" key={i} role="button" tabIndex={0}
            title={\`点击复制：\${e.消息}\`} onClick={() => 复制(e.消息)}
            onKeyDown={ev => { if (ev.key === 'Enter') 复制(e.消息) }}>
            <span className={\`event-status \${e.类型 === '成功' ? 'ok' : e.类型 === '信息' ? 'info' : 'bad'}\`}>
              <图标 名={e.类型 === '成功' ? '勾选圆' : '信息圆'} 尺寸={18} />
            </span>
            <div className="event-main">
              <span className={\`chip \${e.类型 === '成功' ? 'chip-green' : 'chip-red'}\`}>{e.类型}</span>
              <span className="event-msg">{e.消息}</span>
              <span className="event-time">{e.时间}</span>
            </div>
          </div>)}`
const 新 = `          {事件列表.length === 0 && <div className="palette-empty" style={{ padding: 30 }}>
            暂无系统事件。镜像检测、定时任务执行后会自动记录到这里。
          </div>}
          {事件列表.map(e => <div className="event" key={e.id} role="button" tabIndex={0}
            title={\`点击复制：\${e.message}\`} onClick={() => 复制(e.message)}
            onKeyDown={ev => { if (ev.key === 'Enter') 复制(e.message) }}>
            <span className={\`event-status \${e.type === 'success' ? 'ok' : e.type === 'info' ? 'info' : 'bad'}\`}>
              <图标 名={e.type === 'success' ? '勾选圆' : '信息圆'} 尺寸={18} />
            </span>
            <div className="event-main">
              <span className={\`chip \${e.type === 'success' ? 'chip-green' : e.type === 'error' ? 'chip-red' : 'chip-blue'}\`}>
                {e.type === 'success' ? '成功' : e.type === 'error' ? '错误' : e.type === 'warning' ? '警告' : '信息'}
              </span>
              <span className="event-msg">{e.message}</span>
              <span className="event-time">{e.time}</span>
            </div>
          </div>)}`
if (!c.includes(旧)) { console.log('未找到事件渲染块'); process.exit(1) }
c = c.replace(旧, 新)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')