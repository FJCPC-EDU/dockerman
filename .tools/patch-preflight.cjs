const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/编排.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('预检结果')) { console.log('已打过补丁'); process.exit(0) }

// 状态
c = c.replace(
  `  const [提交中, 设提交中] = useState(false)`,
  `  const [提交中, 设提交中] = useState(false)
  const [预检结果, 设预检结果] = useState<{
    valid: boolean; services: number; images: string[]; ports: string[]
    issues: { level: string; message: string }[]; summary: string
  } | null>(null)
  const [预检中, 设预检中] = useState(false)`
)
// 函数
c = c.replace(
  `  async function 保存() {`,
  `  async function 预检() {
    if (!草稿.trim()) { 设预检结果(null); return }
    设预检中(true)
    try { 设预检结果(await api.编排预检(草稿)) }
    catch { 设预检结果(null) }
    finally { 设预检中(false) }
  }

  async function 保存() {`
)
// 编辑态 textarea 后加预检按钮+结果(找到保存按钮那行)
const 锚 = `                <button className="btn btn-primary" onClick={保存}>保存</button>`
const 新 = `                <button className="btn" disabled={预检中} onClick={() => void 预检()}>
                  {预检中 ? '预检中…' : '预检'}
                </button>
                <button className="btn btn-primary" onClick={保存}>保存</button>`
if (!c.includes(锚)) { console.log('未找到保存按钮'); process.exit(1) }
c = c.replace(锚, 新)
// 结果展示:插在 textarea 那个 div 内、按钮组之后
const 锚2 = `                保存</button>
              </div>
            </div>`
const 结果 = `                保存</button>
              </div>
              {预检结果 && <div style={{ marginTop: 8, padding: 10, borderRadius: 8, background: 'var(--bg-soft)' }}>
                <div className={\`chip \${预检结果.valid ? 'chip-green' : 'chip-red'}\`}>{预检结果.summary}</div>
                <div style={{ fontSize: '.72rem', color: 'var(--ink-2)', marginTop: 6 }}>
                  {预检结果.services} 个服务 · {预检结果.images.length} 个镜像 · {预检结果.ports.length} 个端口映射
                </div>
                {预检结果.issues.map((it, i) => <div key={i} style={{ fontSize: '.72rem', marginTop: 4,
                  color: it.level === 'error' ? 'var(--red-500)' : it.level === 'warning' ? 'var(--orange-600)' : 'var(--ink-2)' }}>
                  {it.level === 'error' ? '✗' : it.level === 'warning' ? '⚠' : 'ℹ'} {it.message}
                </div>)}
              </div>}
            </div>`
c = c.replace(锚2, 结果)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')