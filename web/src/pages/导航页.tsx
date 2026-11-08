import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 导航项 } from '../types'
import { 搜索框, 应用图标, 用操作, 提示条, 表单弹窗 } from '../ui'
import { 图标 } from '../icons'

export function 导航页() {
  const [列表, 设列表] = useState<导航项[]>([])
  const [搜索, 设搜索] = useState('')
  const [显示全部, 设显示全部] = useState(true)
  const [编辑中, 设编辑中] = useState<导航项 | null>(null)
  const [新建中, 设新建中] = useState(false)
  const [提交中, 设提交中] = useState(false)
  const { 错误, 消息, 执行, 设错误 } = 用操作()

  const 刷新 = () => api.导航列表().then(设列表).catch(e => 执行('load', () => Promise.reject(e)))
  useEffect(() => { 刷新() }, [])

  const 过滤后 = 列表.filter(a => !搜索 || a.title.includes(搜索) || (a.category ?? '').includes(搜索))
  // 「显示隐藏」在演示里只影响自动发现的条目,便于聚焦手动添加的入口
  const 显示 = 显示全部 ? 过滤后 : 过滤后.filter(a => !a.auto)

  const 分组 = 显示.reduce<Record<string, 导航项[]>>((acc, it) => {
    const c = it.category || '未分类'
    ;(acc[c] ||= []).push(it)
    return acc
  }, {})

  async function 打开(it: 导航项) {
    const 地址 = it.lanUrl || it.url || it.wanUrl
    if (!地址) {
      设错误('这个条目没有可用地址')
      return
    }
    window.open(地址, '_blank', 'noopener,noreferrer')
  }

  async function 删除(it: 导航项) {
    if (it.auto) {
      void 执行('del', () => Promise.reject(new Error('自动发现的条目来自容器端口,请到容器页处理')))
      return
    }
    if (!window.confirm(`确定删除导航条目「${it.title}」吗?`)) return
    await 执行('del', async () => { await api.删除导航(it.id); await 刷新() }, `已删除「${it.title}」`)
  }

  return <div className="page">
    <提示条 错误={错误} 消息={消息} />

    {新建中 && <表单弹窗 标题="添加应用" 提交文案="添加" 提交中={提交中}
      字段={[
        { 键: 'title', 标签: '应用名称', 占位: '例如 我的网盘', 必填: true },
        { 键: 'lanUrl', 标签: '内网地址', 占位: 'http://192.168.1.10:8080', 提示: '局域网可访问的地址' },
        { 键: 'wanUrl', 标签: '外网地址', 占位: 'https://example.com', 提示: '可选' },
        { 键: 'category', 标签: '分类', 默认: '未分类' },
      ]}
      on取消={() => 设新建中(false)}
      on提交={async 值 => {
        设提交中(true)
        const 成功 = await 执行('create', async () => { await api.创建导航(值); await 刷新() }, '应用已添加')
        设提交中(false)
        if (成功) 设新建中(false)
      }} />}

    {编辑中 && <表单弹窗 标题={`编辑 ${编辑中.title}`} 提交文案="保存" 提交中={提交中}
      字段={[
        { 键: 'title', 标签: '应用名称', 默认: 编辑中.title, 必填: true },
        { 键: 'lanUrl', 标签: '内网地址', 默认: 编辑中.lanUrl },
        { 键: 'wanUrl', 标签: '外网地址', 默认: 编辑中.wanUrl },
        { 键: 'category', 标签: '分类', 默认: 编辑中.category },
      ]}
      on取消={() => 设编辑中(null)}
      on提交={async 值 => {
        设提交中(true)
        const 成功 = await 执行('update', async () => { await api.更新导航(编辑中.id, 值); await 刷新() }, '已保存')
        设提交中(false)
        if (成功) 设编辑中(null)
      }} />}

    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索应用名称..." 值={搜索} 变更={设搜索} />
        <button className={`btn ${显示全部 ? 'btn-soft' : ''}`} onClick={() => 设显示全部(!显示全部)}>
          <input type="checkbox" checked={!显示全部} readOnly
            style={{ margin: 0, accentColor: 'var(--green-500)' }} />只看手动添加
        </button>
        <div className="spacer" />
        <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 刷新() }}>
          <图标 名="刷新" 尺寸={15} />
        </button>
        <button className="icon-btn" title="全部展开" onClick={() => 设显示全部(true)}><图标 名="火箭" 尺寸={15} /></button>
        <button className="btn btn-primary" onClick={() => 设新建中(true)}>
          <图标 名="加号" 尺寸={15} />添加应用
        </button>
      </div>
    </div>

    {Object.keys(分组).length === 0
      ? <section className="card group-panel">
        <div className="empty" style={{ padding: 50 }}>
          <图标 名="导航页" 尺寸={28} />
          <h3>{搜索 ? '没有匹配的应用' : '还没有导航条目'}</h3>
          <p>{搜索 ? '换个关键字试试' : '点击「添加应用」录入地址,或启动带端口的容器自动出现'}</p>
        </div>
      </section>
      : Object.entries(分组).map(([分类, 项]) => <section className="card group-panel" key={分类}>
        <div className="group-head">
          <图标 名="下箭头" 尺寸={14} />
          <span className="group-title">{分类}</span>
          <span className="count-badge">{项.length}</span>
        </div>
        <div className="nav-page-grid">
          {项.map(a => <div className="nav-app" key={`${a.auto ? 'auto' : 'manual'}-${a.id}-${a.title}`}>
            <应用图标 名称={a.title} 尺寸={48} />
            <div className="nav-app-name">{a.title}</div>
            <span className={`chip ${a.auto ? 'chip-blue' : 'chip-gray'}`}>{a.auto ? 'AUTO' : '手动'}</span>
            <button className="nav-app-link" onClick={() => 打开(a)} title={a.lanUrl || a.url || a.wanUrl}>
              <图标 名="链接" 尺寸={12} />{a.auto ? `:${a.port}` : '打开'}
            </button>
            {!a.auto && <div style={{ display: 'flex', gap: 4, width: '100%', justifyContent: 'center' }}>
              <button className="icon-btn is-blue" title="编辑" onClick={() => 设编辑中(a)}><图标 名="编辑" 尺寸={12} /></button>
              <button className="icon-btn is-red" title="删除" onClick={() => 删除(a)}><图标 名="删除" 尺寸={12} /></button>
            </div>}
          </div>)}
        </div>
      </section>)}
  </div>
}