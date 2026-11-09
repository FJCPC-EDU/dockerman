const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/应用商店.tsx'
let c = fs.readFileSync(p, 'utf8')

// 1) 类型与状态
c = c.replace(
  `  const [取详情中, 设取详情中] = useState(false)
  const [提交中, 设提交中] = useState(false)`,
  `  const [取详情中, 设取详情中] = useState(false)
  const [提交中, 设提交中] = useState(false)
  const [变量, 设变量] = useState<{ name: string; label: string; description: string; type: string; default: string }[]>([])
  const [变量值, 设变量值] = useState<Record<string, string>>({})
  const [原始compose, 设原始compose] = useState('')
  const [原始env, 设原始env] = useState('')
  const [显示高级, 设显示高级] = useState(false)`
)

// 2) 开始部署:拉变量表单
c = c.replace(
  `  async function 开始部署(a: 模板) {
    设部署目标(a); 设项目名(a.name); 设编排(''); 设取详情中(true)
    try {
      const d = await api.应用商店详情(a.id)
      设编排(d.compose || '')
    } catch (e) {
      设编排('# 拉取模板失败:' + (e as Error).message)
    } finally { 设取详情中(false) }
  }`,
  `  async function 开始部署(a: 模板) {
    设部署目标(a); 设项目名(a.name); 设编排(''); 设取详情中(true)
    设变量([]); 设变量值({}); 设显示高级(false)
    try {
      const v = await api.应用商店变量(a.id)
      const 全部 = [...(v.basic || []), ...(v.advanced || [])]
      设变量(全部)
      const 默认: Record<string, string> = {}
      全部.forEach(x => { 默认[x.name] = x.default || '' })
      设变量值(默认)
      设原始compose(v.compose || '')
      设原始env(v.dotenv || '')
      设编排(v.compose || '')
    } catch (e) {
      // 变量接口不可用时退回简单模板
      try {
        const d = await api.应用商店详情(a.id)
        设编排(d.compose || '')
        设原始compose(d.compose || '')
      } catch (e2) { 设编排('# 拉取模板失败:' + (e2 as Error).message) }
    } finally { 设取详情中(false) }
  }

  async function 改变量(name: string, value: string) {
    const 新 = { ...变量值, [name]: value }
    设变量值(新)
    try {
      const r = await api.应用商店渲染({ compose: 原始compose, dotenv: 原始env, vars: 变量, values: 新 })
      设编排(r.compose)
    } catch { /* 渲染失败保留上次内容,不阻塞编辑 */ }
  }`
)

// 3) 确认部署前再渲染一次(防止直接改了 textarea 后变量值不同步)
c = c.replace(
  `    设提交中(true)
    const 成功 = await 执行('deploy', async () => {
      await api.创建项目(项目名.trim(), 编排)`,
  `    设提交中(true)
    const 成功 = await 执行('deploy', async () => {
      let 最终 = 编排
      if (变量.length) {
        try { 最终 = (await api.应用商店渲染({ compose: 原始compose, dotenv: 原始env, vars: 变量, values: 变量值 })).compose }
        catch { /* 用当前编辑器内容 */ }
      }
      await api.创建项目(项目名.trim(), 最终)`)

// 4) 弹窗:加变量表单(插在项目名 label 之前)
const 锚 = `        <div className="modal-body">
          <label className="form-field">
            <span className="form-label">项目名称<em className="req">*</em></span>`
const 表单 = `        <div className="modal-body">
          {变量.length > 0 && <div className="form-field">
            <span className="form-label">部署配置 <span className="chip chip-blue">基础</span></span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {变量.filter(v => !v.description?.includes('advanced')).slice(0, 4).map(v => <label className="form-field" key={v.name}>
                <span className="form-label">{v.label || v.name}</span>
                <input className="input" value={变量值[v.name] ?? ''} placeholder={v.default}
                  onChange={e => void 改变量(v.name, e.target.value)} />
                {v.description && <span className="form-hint">{v.description}</span>}
              </label>)}
            </div>
          </div>}
          <label className="form-field">
            <span className="form-label">项目名称<em className="req">*</em></span>`
if (!c.includes('部署配置 <span')) {
  c = c.replace(锚, 表单)
  console.log('已插入变量表单')
}

fs.writeFileSync(p, c, 'utf8')
console.log('完成')