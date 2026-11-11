import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { 搜索框, 分段, 应用图标, 用操作, 提示条 } from '../ui'
import { 图标 } from '../icons'

type 模板 = {
  id: number
  name: string
  category: string
  description: string
  version: string
  logo: string
  website: string
  file: string
}

const 分类中文: Record<string, string> = {
  network: '网络', platform: '平台', media: '娱乐', entertainment: '娱乐',
  files: '文件', file: '文件', image: '图像', hobby: '爱好',
  productivity: '生产力', social: '社交', knowledge: '知识库',
  other: '其他', game: '游戏',
}

function 中文分类(raw: string): string {
  const k = (raw || '').toLowerCase()
  return 分类中文[k] || raw || '其他'
}

export function 应用商店页({ 跳转 }: { 跳转: (p: string) => void }) {
  const [全部, 设全部] = useState<模板[]>([])
  const [来源, 设来源] = useState('')
  const [源状态, 设源状态] = useState<{
    connected: boolean; status: string; summary: string; source: string
    cacheAgeSec: number; appCount: number; candidateCount: number
  } | null>(null)
  const [重测中, 设重测中] = useState(false)
  const [分类, 设分类] = useState('全部')
  const [搜索, 设搜索] = useState('')
  const [显示数, 设显示数] = useState(12)
  const [载入中, 设载入中] = useState(true)
  const [部署目标, 设部署目标] = useState<模板 | null>(null)
  const [项目名, 设项目名] = useState('')
  const [编排, 设编排] = useState('')
  const [取详情中, 设取详情中] = useState(false)
  const [提交中, 设提交中] = useState(false)
  const [变量, 设变量] = useState<{ name: string; label: string; description: string; type: string; default: string; category: string }[]>([])
  const [变量值, 设变量值] = useState<Record<string, string>>({})
  const [原始compose, 设原始compose] = useState('')
  const [原始env, 设原始env] = useState('')
  const [显示高级, 设显示高级] = useState(false)
  const { 错误, 消息, 执行, 设消息 } = 用操作()

  const 刷新 = () => {
    设载入中(true)
    api.应用商店列表()
      .then(r => { 设全部(r.apps ?? []); 设来源(r.source ?? '') })
      .catch(e => 执行('load', () => Promise.reject(e)))
      .finally(() => 设载入中(false))
    api.应用商店源状态().then(设源状态).catch(() => {})
  }
  useEffect(() => { 刷新() }, [])

  async function 重测源() {
    设重测中(true)
    await 执行('retest', async () => {
      const r = await api.应用商店源重测()
      设消息(r.message + ' · ' + r.appCount + ' 个模板')
    })
    刷新()
    设重测中(false)
  }

  const 分类列表 = useMemo(() => {
    const m = new Map<string, number>()
    for (const a of 全部) {
      const c = 中文分类(a.category)
      m.set(c, (m.get(c) ?? 0) + 1)
    }
    return [{ 标签: '全部', 数量: 全部.length }, ...[...m.entries()].sort((a, b) => b[1] - a[1]).map(([标签, 数量]) => ({ 标签, 数量 }))]
  }, [全部])

  const 过滤后 = 全部.filter(a =>
    (分类 === '全部' || 中文分类(a.category) === 分类) &&
    (!搜索 || a.name.includes(搜索) || (a.description ?? '').includes(搜索)))
  const 列表 = 过滤后.slice(0, 显示数)

  async function 开始部署(a: 模板) {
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
  }

  async function 确认部署() {
    if (!部署目标) return
    if (!项目名.trim() || !编排.trim()) return
    设提交中(true)
    const 成功 = await 执行('deploy', async () => {
      let 最终 = 编排
      if (变量.length) {
        try { 最终 = (await api.应用商店渲染({ compose: 原始compose, dotenv: 原始env, vars: 变量, values: 变量值 })).compose }
        catch { /* 用当前编辑器内容 */ }
      }
      await api.创建项目(项目名.trim(), 最终)
      await api.项目操作(项目名.trim(), 'start').catch(() => { /* 启动失败留给编排页展示 */ })
    }, `已部署「${项目名.trim()}」,可在编排页查看`)
    设提交中(false)
    if (成功) { 设部署目标(null); 跳转('/compose') }
  }

  return <div className="page">
    <提示条 错误={错误} 消息={消息} />

    {部署目标 && <div className="modal-mask" onClick={() => 设部署目标(null)}>
      <div className="modal" style={{ width: 'min(680px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="部署应用">
        <div className="modal-head">
          <h3 className="modal-title">部署 {部署目标.name}</h3>
          <button className="icon-btn" onClick={() => 设部署目标(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          {变量.length > 0 && <div className="form-field">
            <span className="form-label">部署配置</span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {变量.filter(v => v.category !== 'advanced').map(v => <label className="form-field" key={v.name}>
                <span className="form-label">{v.label || v.name} <span className="chip chip-gray">{v.type}</span></span>
                <input className="input" value={变量值[v.name] ?? ''} placeholder={v.default}
                  onChange={e => void 改变量(v.name, e.target.value)} />
              </label>)}
            </div>
            {变量.some(v => v.category === 'advanced') && <>
              <button className="btn" style={{ marginTop: 8 }} onClick={() => 设显示高级(!显示高级)}>
                {显示高级 ? '收起' : '展开'}高级配置({变量.filter(v => v.category === 'advanced').length} 项)
              </button>
              {显示高级 && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 8 }}>
                {变量.filter(v => v.category === 'advanced').map(v => <label className="form-field" key={v.name}>
                  <span className="form-label">{v.label || v.name} <span className="chip chip-gray">{v.type}</span></span>
                  <input className="input" value={变量值[v.name] ?? ''} placeholder={v.default}
                    onChange={e => void 改变量(v.name, e.target.value)} />
                </label>)}
              </div>}
            </>}
          </div>}
          <label className="form-field">
            <span className="form-label">项目名称<em className="req">*</em></span>
            <input className="input" value={项目名} onChange={e => 设项目名(e.target.value)} placeholder="文件夹名" />
            <span className="form-hint">会在项目根目录下创建同名文件夹,写入 compose 后启动</span>
          </label>
          <label className="form-field">
            <span className="form-label">compose 内容<em className="req">*</em></span>
            {取详情中
              ? <div className="palette-empty">正在拉取模板…</div>
              : <textarea className="input" rows={12} value={编排} onChange={e => 设编排(e.target.value)} spellCheck={false} />}
            <span className="form-hint">可直接改端口、卷挂载等;保存后可在编排页继续编辑</span>
          </label>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => 设部署目标(null)}>取消</button>
          <button className="btn btn-primary" disabled={提交中 || 取详情中 || !项目名.trim() || !编排.trim()} onClick={确认部署}>
            {提交中 ? '部署中…' : '创建并启动'}
          </button>
        </div>
      </div>
    </div>}

    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索应用名称或描述..." 值={搜索} 变更={v => { 设搜索(v); 设显示数(12) }} />
        <分段 项={分类列表.slice(0, 8)} 当前={分类} 变更={v => { 设分类(v); 设显示数(12) }} />
        <div className="spacer" />
        <button className={`chip ${源状态?.connected ? 'chip-green' : 'chip-red'}`} style={{ cursor: 'pointer', border: 0 }}
          disabled={重测中}
          title={`${源状态?.source || 来源 || '未连接'} · ${源状态?.candidateCount ?? 0} 个候选源 · 点击重测`}
          onClick={() => void 重测源()}>
          <span className="dot" />{重测中 ? '重测中…' : (源状态?.summary || (载入中 ? '连接中…' : '模板源未连接'))}
        </button>
        <span className="chip chip-gray">{全部.length} 个模板</span>
        <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 设分类('全部'); 设显示数(12); 刷新() }}>
          <图标 名="刷新" 尺寸={15} />
        </button>
      </div>
    </div>

    {载入中
      ? <div className="empty" style={{ padding: 60 }}><图标 名="应用商店" 尺寸={28} /><p>正在拉取模板列表…</p></div>
      : 列表.length === 0
        ? <div className="empty" style={{ padding: 60 }}>
          <图标 名="应用商店" 尺寸={28} />
          <h3>没有匹配的应用</h3>
          <p>{全部.length === 0 ? '模板源不可达,检查网络或在设置里配置 APPSTORE_CDN_URL' : '换个关键字或分类试试'}</p>
        </div>
        : <div className="appstore-grid">
          {列表.map(a => <article className="app-card" key={a.id}>
            <div className="app-top">
              <应用图标 名称={a.name} 尺寸={40} 图片地址={a.logo || undefined} />
              <div style={{ minWidth: 0 }}>
                <div className="app-name" title={a.name}>{a.name}</div>
                <div className="app-ver">{a.version || 'latest'}</div>
              </div>
            </div>
            <div><span className="chip chip-orange">{中文分类(a.category)}</span></div>
            <p className="app-desc" title={a.description}>{a.description}</p>
            <div className="app-foot">
              {a.website
                ? <a className="link-mini" href={a.website} target="_blank" rel="noopener noreferrer">官网</a>
                : <span />}
              <button className="app-deploy" onClick={() => 开始部署(a)}>部署</button>
            </div>
          </article>)}
        </div>}

    {!载入中 && 显示数 < 过滤后.length && <div style={{ display: 'flex', justifyContent: 'center' }}>
      <button className="btn" onClick={() => 设显示数(显示数 + 12)}>
        加载更多 ({列表.length} / {过滤后.length})
      </button>
    </div>}
  </div>
}