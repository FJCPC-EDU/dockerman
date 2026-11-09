const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/导航页.tsx'
let c = fs.readFileSync(p, 'utf8')

// 状态
c = c.replace(
  `  const [仅已改, 设仅已改] = useState(false)`,
  `  const [仅已改, 设仅已改] = useState(false)
  const [分类列表, 设分类列表] = useState<string[]>(['未分类'])
  const [分类弹窗, 设分类弹窗] = useState(false)
  const [新分类, 设新分类] = useState('')`
)
// 刷新同时拉分类
c = c.replace(
  `    api.导航列表().then(设列表).catch(e => 执行('load', () => Promise.reject(e))).finally(() => 设载入中(false))
  }
  useEffect(() => { 刷新() }, [])`,
  `    Promise.all([api.导航列表(), api.导航分类()])
      .then(([l, cats]) => { 设列表(l); 设分类列表(cats) })
      .catch(e => 执行('load', () => Promise.reject(e))).finally(() => 设载入中(false))
  }
  useEffect(() => { 刷新() }, [])`
)
// 函数:隐藏/分类管理
c = c.replace(
  `  async function 恢复自动(it: 导航项) {`,
  `  async function 切隐藏(it: 导航项) {
    await 执行('hide', async () => {
      await api.保存导航覆盖(it.container, {
        title: it.title, lanUrl: it.lanUrl, wanUrl: it.wanUrl,
        category: it.category, hidden: !it.hidden,
      })
      await 刷新()
    }, it.hidden ? '「' + it.title + '」已恢复显示' : '「' + it.title + '」已隐藏')
  }

  async function 加分类() {
    const v = 新分类.trim()
    if (!v || 分类列表.includes(v)) return
    await 执行('cat', async () => {
      await api.保存导航分类([...分类列表.filter(x => x !== '未分类'), v])
      设新分类('')
      await 刷新()
    }, '分类「' + v + '」已添加')
  }

  async function 删分类(名: string) {
    await 执行('cat', async () => {
      await api.保存导航分类(分类列表.filter(x => x !== 名 && x !== '未分类'))
      await 刷新()
    }, '分类「' + 名 + '」已删除')
  }

  async function 恢复自动(it: 导航项) {`
)

// 编辑弹窗:加分类字段(在 外网地址 字段后)
c = c.replace(
  `        { 键: 'wanUrl', 标签: '外网地址', 默认: 编辑中.wanUrl, 占位: 'https://example.com', 提示: '可选' },
      ]}`,
  `        { 键: 'wanUrl', 标签: '外网地址', 默认: 编辑中.wanUrl, 占位: 'https://example.com', 提示: '可选' },
        { 键: 'category', 标签: '分类', 默认: 编辑中.category || '未分类', 占位: '未分类' },
      ]}`
)
// 提交时带分类/Hidden
c = c.replace(
  `          await api.保存导航覆盖(编辑中.container, { title: 值.title, lanUrl: 值.lanUrl, wanUrl: 值.wanUrl })`,
  `          await api.保存导航覆盖(编辑中.container, {
            title: 值.title, lanUrl: 值.lanUrl, wanUrl: 值.wanUrl,
            category: 值.category, hidden: 编辑中.hidden,
          })`
)

// 工具栏:加「分类管理」按钮 + 显示隐藏开关
const 锚 = `        <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 刷新() }}>`
c = c.replace(锚, `        <button className="btn" onClick={() => 设分类弹窗(true)}><图标 名="设置" 尺寸={14} />分类管理</button>
` + 锚)

// 分类管理弹窗(插在编辑弹窗之前)
const 锚2 = `    {编辑中 && <表单弹窗`
const 分类弹窗 = `    {分类弹窗 && <div className="modal-mask" onClick={() => 设分类弹窗(false)}>
      <div className="modal" style={{ width: 'min(460px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="分类管理">
        <div className="modal-head">
          <h3 className="modal-title">分类管理</h3>
          <button className="icon-btn" onClick={() => 设分类弹窗(false)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          {分类列表.map(x => <div className="history-row" key={x}>
            <span style={{ flex: 1, fontSize: '.82rem' }}>{x}</span>
            {x !== '未分类' && <button className="icon-btn is-red" title="删除分类"
              onClick={() => void 删分类(x)}><图标 名="删除" 尺寸={12} /></button>}
          </div>)}
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="input" style={{ flex: 1 }} value={新分类} onChange={e => 设新分类(e.target.value)}
              placeholder="新分类名称" />
            <button className="btn btn-primary" onClick={() => void 加分类()}>添加</button>
          </div>
        </div>
        <div className="modal-foot"><button className="btn btn-primary" onClick={() => 设分类弹窗(false)}>关闭</button></div>
      </div>
    </div>}

`
if (!c.includes('aria-label="分类管理"')) {
  c = c.replace(锚2, 分类弹窗 + 锚2)
  console.log('已插入分类管理弹窗')
}

// 卡片:加隐藏按钮与外网地址
c = c.replace(
  `            <button className="nav-app-link" onClick={() => 打开(a)} title={a.lanUrl || a.wanUrl || '未设置地址'}>
              <图标 名="链接" 尺寸={12} />{a.port ? \`:\${a.port}\` : '打开'}
            </button>
            <div style={{ display: 'flex', gap: 4, width: '100%', justifyContent: 'center' }}>
              <button className="icon-btn is-blue" title="修改地址" onClick={() => 设编辑中(a)}>
                <图标 名="编辑" 尺寸={12} />
              </button>`,
  `            <div style={{ display: 'flex', gap: 4, width: '100%', justifyContent: 'center' }}>
              <button className="nav-app-link" onClick={() => 打开(a)} title={a.lanUrl || a.wanUrl || '未设置地址'}>
                <图标 名="链接" 尺寸={12} />内网
              </button>
              {a.wanUrl && <button className="nav-app-link" onClick={() => window.open(a.wanUrl, '_blank', 'noopener,noreferrer')}
                title={a.wanUrl}><图标 名="链接" 尺寸={12} />外网</button>}
            </div>
            <div style={{ display: 'flex', gap: 4, width: '100%', justifyContent: 'center' }}>
              <button className="icon-btn is-blue" title="修改地址" onClick={() => 设编辑中(a)}>
                <图标 名="编辑" 尺寸={12} />
              </button>
              <button className="icon-btn" title={a.hidden ? '恢复显示' : '隐藏'} onClick={() => void 切隐藏(a)}>
                <图标 名={a.hidden ? '眼睛' : '眼睛'} 尺寸={12} />
              </button>`)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')