import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { 搜索框, 用操作, 提示条, 表单弹窗 } from '../ui'
import { 图标 } from '../icons'

type 文章 = {
  slug: string
  title: string
  link: string
  summary: string
  published: string
  content?: string
}

function 日期(s: string): string {
  if (!s) return '-'
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleDateString('zh-CN')
}

export function 教程页() {
  const [列表, 设列表] = useState<文章[]>([])
  const [源, 设源] = useState('')
  const [错误, 设错误] = useState('')
  const [搜索, 设搜索] = useState('')
  const [选中, 设选中] = useState(0)
  const [正文, 设正文] = useState('')
  const [载入中, 设载入中] = useState(true)
  const [配置中, 设配置中] = useState(false)
  const [提交中, 设提交中] = useState(false)
  const [已读集合, 设已读集合] = useState<Record<string, boolean>>({})
  const 已读引用 = useRef<Record<string, boolean>>({})
  const 设已读 = (v: Record<string, boolean>) => { 已读引用.current = v; 设已读集合(v) }
  const { 错误: 操作错误, 消息, 执行 } = 用操作()

  // 已读状态存 KV(跨设备/重建容器不丢)。加载时合并而非覆盖,
  // 避免异步 KV 响应晚于「打开文章自动标记」而把刚写入的已读冲掉。
  useEffect(() => {
    api.读取KV().then(kv => {
      let 远端: Record<string, boolean> = {}
      try { 远端 = JSON.parse(kv['tutorials.read'] || '{}') } catch { /* 忽略损坏配置 */ }
      设已读({ ...远端, ...已读引用.current })
    }).catch(() => {})
  }, [])
  async function 标记已读(slug: string) {
    if (已读引用.current[slug]) return
    const 新 = { ...已读引用.current, [slug]: true }
    设已读(新)
    await api.写KV('tutorials.read', JSON.stringify(已读引用.current)).catch(() => {})
  }
  async function 全部已读() {
    const 新: Record<string, boolean> = { ...已读引用.current }
    for (const a of 列表) 新[a.slug] = true
    设已读(新)
    await api.写KV('tutorials.read', JSON.stringify(已读引用.current)).catch(() => {})
  }
  async function 清除已读() {
    设已读({})
    await api.写KV('tutorials.read', '{}').catch(() => {})
  }

  const 刷新 = async (force = false) => {
    设载入中(true); 设错误('')
    try {
      const r = await api.教程列表(force)
      设列表(r.articles ?? [])
      设源(r.source ?? '')
      设错误(r.error ?? '')
      if ((r.articles ?? []).length && 选中 >= (r.articles ?? []).length) 设选中(0)
    } catch (e) {
      设错误((e as Error).message)
    } finally {
      设载入中(false)
    }
  }
  useEffect(() => { void 刷新() }, [])

  async function 恢复默认() {
    await 执行('reset', async () => {
      await api.保存教程源('')
      await 刷新(true)
    }, '已恢复内置默认教程源')
  }

  const 当前 = 列表[选中]

  useEffect(() => {
    if (!当前) { 设正文(''); return }
    void 标记已读(当前.slug)
    设正文('读取中…')
    api.教程详情(当前.slug).then(a => 设正文(a.content || a.summary || '(无正文)'))
      .catch(e => 设正文('读取失败:' + e.message))
  }, [当前?.slug])

  const 显示 = 列表.filter(a => !搜索 || a.title.includes(搜索) || a.summary.includes(搜索))

  return <div className="page">
    <提示条 错误={操作错误 || 错误} 消息={消息} />

    {配置中 && <表单弹窗 标题="配置教程源" 提交文案="保存" 提交中={提交中}
      字段={[{ 键: 'url', 标签: 'RSS / Atom 地址', 默认: 源, 占位: 'https://example.com/feed.xml',
        提示: '支持 RSS 2.0 与 Atom;保存后会立即重新抓取' }]}
      on取消={() => 设配置中(false)}
      on提交={async 值 => {
        设提交中(true)
        const 成功 = await 执行('save', async () => {
          await api.保存教程源(值.url.trim())
          await 刷新(true)
        }, '教程源已保存')
        设提交中(false)
        if (成功) 设配置中(false)
      }} />}

    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索教程标题或摘要..." 值={搜索} 变更={设搜索} />
        <div className="spacer" />
        <span className="chip chip-gray">{列表.length} 篇</span>
        <span className="chip chip-green" title="已读 / 总数">{列表.filter(a => 已读集合[a.slug]).length} 已读</span>
        <button className="btn" title="标记全部为已读" onClick={() => void 全部已读()}>
          <图标 名="勾选圆" 尺寸={14} />全部已读</button>
        <button className="btn" title="清除已读标记" onClick={() => void 清除已读()}>
          <图标 名="重放" 尺寸={14} />清除已读</button>
        <button className="btn" onClick={() => 设配置中(true)}>
          <图标 名="设置" 尺寸={14} />配置教程源
        </button>
        {源 && 源 !== 'https://www.ruanyifeng.com/blog/atom.xml' &&
          <button className="btn" onClick={() => void 恢复默认()} title="恢复内置默认教程源">
            <图标 名="重放" 尺寸={14} />恢复默认
          </button>}
        <button className="icon-btn" title="刷新" onClick={() => void 刷新(true)}>
          <图标 名="刷新" 尺寸={15} />
        </button>
      </div>
    </div>

    {载入中 && <div className="empty" style={{ padding: 50 }}><图标 名="教程" 尺寸={26} /><p>正在拉取教程…</p></div>}

    {!载入中 && 列表.length === 0 && <section className="card">
      <div className="empty" style={{ padding: 60 }}>
        <图标 名="教程" 尺寸={30} />
        <h3>{源 ? '教程源里没有文章' : '还没有配置教程源'}</h3>
        <p>{源 ? '源地址:' + 源 : '填一个 RSS/Atom 地址,面板会自动抓取并缓存 10 分钟'}</p>
        <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={() => 设配置中(true)}>
          <图标 名="设置" 尺寸={14} />{源 ? '修改教程源' : '配置教程源'}
        </button>
      </div>
    </section>}

    {!载入中 && 列表.length > 0 && <div className="tutorial-layout">
      <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="logs-head"><图标 名="教程" 尺寸={13} />教程列表</div>
        <div style={{ maxHeight: 560, overflowY: 'auto' }}>
          {显示.map(a => {
            const i = 列表.indexOf(a)
            const 已读 = !!已读集合[a.slug]
            return <button key={a.slug} className={`tutorial-item ${i === 选中 ? 'active' : ''}`}
              style={已读 && i !== 选中 ? { opacity: .62 } : undefined}
              onClick={() => 设选中(i)}>
              <div className="tutorial-item-title">
                {已读 && <span className="chip chip-green" style={{ marginRight: 6, padding: '0 4px', fontSize: '.6rem' }}>已读</span>}
                {a.title}</div>
              <div className="tutorial-item-meta">{日期(a.published)}</div>
              <div className="tutorial-item-sum">{a.summary}</div>
            </button>
          })}
          {显示.length === 0 && <div className="palette-empty">没有匹配的文章</div>}
        </div>
      </section>

      <section className="card">
        {当前
          ? <>
            <div className="section-head" style={{ marginBottom: 8 }}>
              <h2 className="section-title" style={{ fontSize: '.95rem' }}>{当前.title}</h2>
              {当前.link && <a className="link-mini" href={当前.link} target="_blank" rel="noopener noreferrer">原文</a>}
            </div>
            <div className="setting-hint" style={{ marginBottom: 10 }}>{日期(当前.published)}</div>
            <div className="tutorial-body" dangerouslySetInnerHTML={{ __html: 净化(正文) }} />
          </>
          : <div className="empty" style={{ padding: 40 }}><p>选择左侧文章查看</p></div>}
      </section>
    </div>}
  </div>
}

// 只保留安全的标签与属性,避免 RSS 里的脚本进入页面
function 净化(html: string): string {
  if (!html) return ''
  let s = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son\w+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son\w+\s*=\s*'[^']*'/gi, '')
    .replace(/javascript:/gi, '')
  return s
}