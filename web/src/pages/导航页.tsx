import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 导航项 } from '../types'
import { 搜索框, 应用图标, 用操作, 提示条, 表单弹窗 } from '../ui'
import { 图标 } from '../icons'

// 导航页:条目由运行中容器的端口自动生成,用户只能改标题与访问地址。
export function 导航页() {
  const [列表, 设列表] = useState<导航项[]>([])
  const [搜索, 设搜索] = useState('')
  const [仅已改, 设仅已改] = useState(false)
  const [分类列表, 设分类列表] = useState<string[]>(['未分类'])
  const [分类弹窗, 设分类弹窗] = useState(false)
  const [新分类, 设新分类] = useState('')
  const [编辑中, 设编辑中] = useState<导航项 | null>(null)
  const [提交中, 设提交中] = useState(false)
  const [载入中, 设载入中] = useState(true)
  const { 错误, 消息, 执行, 设消息 } = 用操作()

  const 刷新 = () => {
    设载入中(true)
    Promise.all([api.导航列表(), api.导航分类()])
      .then(([l, cats]) => { 设列表(l); 设分类列表(cats) })
      .catch(e => 执行('load', () => Promise.reject(e))).finally(() => 设载入中(false))
  }
  useEffect(() => { 刷新() }, [])

  const 过滤后 = 列表.filter(a =>
    (!搜索 || a.title.includes(搜索) || a.container.includes(搜索) || a.lanUrl.includes(搜索)) &&
    (!仅已改 || a.overridden))

  const 分组 = 过滤后.reduce<Record<string, 导航项[]>>((acc, it) => {
    const c = it.category || '未分类'
    ;(acc[c] ||= []).push(it)
    return acc
  }, {})

  function 打开(it: 导航项) {
    const 地址 = it.lanUrl || it.wanUrl
    if (!地址) {
      设编辑中(it)   // 没有地址就直接引导去填
      return
    }
    window.open(地址, '_blank', 'noopener,noreferrer')
  }

  async function 切隐藏(it: 导航项) {
    await 执行('hide', async () => {
      await api.保存导航覆盖(it.container, {
        title: it.title, lanUrl: it.lanUrl, wanUrl: it.wanUrl,
        category: it.category, hidden: !it.hidden,
      })
      await 刷新()
    }, it.hidden ? '「' + it.title + '」已恢复显示' : '「' + it.title + '」已隐藏')
  }

  async function 重建() {
    await 执行('rebuild', async () => {
      const r = await api.重建导航()
      await 刷新()
      设消息(r.message + (r.removed ? ` · 清理 ${r.removed} 个失效配置` : ' · 无失效配置'))
    })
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

  async function 恢复自动(it: 导航项) {
    await 执行('reset', async () => { await api.重置导航覆盖(it.container); await 刷新() }, `「${it.title}」已恢复自动地址`)
  }

  return <div className="page">
    <提示条 错误={错误} 消息={消息} />

    {分类弹窗 && <div className="modal-mask" onClick={() => 设分类弹窗(false)}>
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

    {编辑中 && <表单弹窗 标题={`编辑「${编辑中.container}」`} 提交文案="保存" 提交中={提交中}
      字段={[
        { 键: 'title', 标签: '显示名称', 默认: 编辑中.title, 占位: 编辑中.container },
        { 键: 'lanUrl', 标签: '内网地址', 默认: 编辑中.lanUrl, 占位: 'http://192.168.1.10:8080',
          提示: `容器 ${编辑中.container} 发布的端口是 ${编辑中.port || '未知'},可改成反代地址` },
        { 键: 'wanUrl', 标签: '外网地址', 默认: 编辑中.wanUrl, 占位: 'https://example.com', 提示: '可选' },
        { 键: 'category', 标签: '分类', 默认: 编辑中.category || '未分类', 占位: '未分类' },
      ]}
      on取消={() => 设编辑中(null)}
      on提交={async 值 => {
        设提交中(true)
        const 成功 = await 执行('save', async () => {
          await api.保存导航覆盖(编辑中.container, {
            title: 值.title, lanUrl: 值.lanUrl, wanUrl: 值.wanUrl,
            category: 值.category, hidden: 编辑中.hidden,
          })
          await 刷新()
        }, '已保存')
        设提交中(false)
        if (成功) 设编辑中(null)
      }} />}

    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索应用名称或地址..." 值={搜索} 变更={设搜索} />
        <button className={`btn ${仅已改 ? 'btn-soft' : ''}`} onClick={() => 设仅已改(!仅已改)}>
          <input type="checkbox" checked={仅已改} readOnly
            style={{ margin: 0, accentColor: 'var(--green-500)' }} />只看已修改
        </button>
        <div className="spacer" />
        <span className="chip chip-gray">来自运行中容器的端口</span>
        <button className="btn" title="清理已不存在容器的导航配置" onClick={() => void 重建()}>
          <图标 名="重放" 尺寸={14} />重建导航</button>
        <button className="btn" onClick={() => 设分类弹窗(true)}><图标 名="设置" 尺寸={14} />分类管理</button>
        <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 刷新() }}>
          <图标 名="刷新" 尺寸={15} />
        </button>
      </div>
    </div>

    {载入中 && <div className="empty" style={{ padding: 50 }}><图标 名="导航页" 尺寸={26} /><p>正在读取容器端口…</p></div>}

    {!载入中 && Object.keys(分组).length === 0
      ? <section className="card group-panel">
        <div className="empty" style={{ padding: 50 }}>
          <图标 名="导航页" 尺寸={28} />
          <h3>{搜索 || 仅已改 ? '没有匹配的应用' : '还没有可用的入口'}</h3>
          <p>{搜索 || 仅已改 ? '换个关键字试试' : '启动带端口映射的容器后,入口会自动出现在这里'}</p>
        </div>
      </section>
      : !载入中 && Object.entries(分组).map(([分类, 项]) => <section className="card group-panel" key={分类}>
        <div className="group-head">
          <图标 名="下箭头" 尺寸={14} />
          <span className="group-title">{分类}</span>
          <span className="count-badge">{项.length}</span>
        </div>
        <div className="nav-page-grid">
          {项.map(a => <div className="nav-app" key={a.container}>
            <应用图标 名称={a.title} 尺寸={48} />
            <div className="nav-app-name" title={a.container}>{a.title}</div>
            <span className={`chip ${a.auto ? 'chip-blue' : 'chip-gray'}`}>
              {a.auto ? (a.overridden ? '已改' : 'AUTO') : '容器已下线'}
            </span>
            <div style={{ display: 'flex', gap: 4, width: '100%', justifyContent: 'center' }}>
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
              </button>
              {a.overridden && <button className="icon-btn" title="恢复自动地址" onClick={() => 恢复自动(a)}>
                <图标 名="重放" 尺寸={12} />
              </button>}
            </div>
          </div>)}
        </div>
      </section>)}
  </div>
}