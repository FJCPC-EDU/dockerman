const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/容器.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('备注表')) { console.log('已打过补丁'); process.exit(0) }

// 类型加备注字段
c = c.replace(`type 行 = { id: string; 名: string; 短ID: string; 镜像: string; 状态: string; 资源: string; 端口: string; 自身: boolean }`,
  `type 行 = { id: string; 名: string; 短ID: string; 镜像: string; 状态: string; 资源: string; 端口: string; 自身: boolean; 备注: string }`)
// 演示行加 备注
c = c.replace(/端口: '(\d+:\d+)', 自身: false \}/g, "端口: '$1', 自身: false, 备注: '' }")
// 状态
c = c.replace(
  `  const [资源表, 设资源表] = useState<Record<string, string>>({})`,
  `  const [资源表, 设资源表] = useState<Record<string, string>>({})
  const [备注表, 设备注表] = useState<Record<string, string>>({})
  const [备注编辑, 设备注编辑] = useState<{ name: string; value: string } | null>(null)
  const [备注提交中, 设备注提交中] = useState(false)`
)
// 刷新拉备注
c = c.replace(
  `  const 刷新 = () => api.容器列表().then(设实时).catch(e => 执行('load', () => Promise.reject(e)))`,
  `  const 刷新 = () => {
    api.容器列表().then(设实时).catch(e => 执行('load', () => Promise.reject(e)))
    api.容器备注().then(设备注表).catch(() => {})
  }`
)
// 行里填备注
c = c.replace(
  `        端口: c.Ports?.[0] ? \`\${c.Ports[0].PublicPort}:\${c.Ports[0].PrivatePort}\` : '-',`,
  `        端口: c.Ports?.[0] ? \`\${c.Ports[0].PublicPort}:\${c.Ports[0].PrivatePort}\` : '-',
        备注: 备注表[(c.Names?.[0] || '').replace(/^\\//, '')] ?? '',`
)
// 函数:保存备注
c = c.replace(
  `  async function 更新容器(目标: 行) {`,
  `  async function 保存备注() {
    if (!备注编辑) return
    设备注提交中(true)
    const 成功 = await 执行('remark', async () => {
      await api.保存容器备注(备注编辑.name, 备注编辑.value)
      设备注表(await api.容器备注())
      设备注编辑(null)
    }, '备注已保存')
    设备注提交中(false)
    return 成功
  }

  async function 更新容器(目标: 行) {`
)
// 列:在 名称 列后插入备注列
c = c.replace(
  `        { 键: '镜像', 标题: '镜像', 排序: true, 宽: '210px', 渲染: r => <span className="mono">{r.镜像}</span> },`,
  `        { 键: '备注', 标题: '备注', 宽: '150px', 渲染: r => <button className="link-mini" style={{ border: 0, background: 'transparent', padding: 0, textAlign: 'left' }}
          title="点击编辑备注" onClick={() => 设备注编辑({ name: r.名, value: r.备注 || '' })}>
          {r.备注 || <span style={{ color: 'var(--ink-4)' }}>+ 添加备注</span>}</button> },
        { 键: '镜像', 标题: '镜像', 排序: true, 宽: '210px', 渲染: r => <span className="mono">{r.镜像}</span> },`
)
// 详情信息卡:加备注行
c = c.replace(
  `        信息卡={[{ 标题: '端口 / 资源', 行: [{ 键: 'PORT', 值: r.端口 }, { 键: 'CPU', 值: '-' }, { 键: 'MEM', 值: '-' }] }]}`,
  `        信息卡={[{ 标题: '端口 / 资源', 行: [{ 键: 'PORT', 值: r.端口 }, { 键: 'CPU', 值: '-' }, { 键: 'MEM', 值: '-' }, { 键: '备注', 值: r.备注 || '-' }] }]}`
)
// 备注编辑弹窗:插在 return 开头
const 锚 = `    <提示条 错误={错误} 消息={消息} />`
const 弹窗 = `    {备注编辑 && <div className="modal-mask" onClick={() => 设备注编辑(null)}>
      <div className="modal" style={{ width: 'min(440px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="编辑容器备注">
        <div className="modal-head">
          <h3 className="modal-title">备注 · {备注编辑.name}</h3>
          <button className="icon-btn" onClick={() => 设备注编辑(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <label className="form-field">
            <span className="form-label">备注内容</span>
            <textarea className="input" rows={3} maxLength={128} value={备注编辑.value}
              placeholder="给这个容器加个说明..." onChange={e => 设备注编辑({ ...备注编辑, value: e.target.value })} />
            <span className="form-hint">最多 128 字;留空可清除</span>
          </label>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => 设备注编辑(null)}>取消</button>
          <button className="btn btn-primary" disabled={备注提交中} onClick={() => void 保存备注()}>
            {备注提交中 ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>}
` + 锚
c = c.replace(锚, 弹窗)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')