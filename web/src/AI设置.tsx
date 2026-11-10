import { useEffect, useState } from 'react'
import { api } from './api'
import { 图标 } from './icons'

type 连接 = {
  id: string; name: string; baseUrl: string; apiKey: string; apiKeySet: boolean
  model: string; protocol: string; temperature: number; maxTokens: number; verified: boolean
}

const 空草稿 = { id: '', name: '', baseUrl: 'https://api.openai.com/v1', apiKey: '', apiKeySet: false, model: 'gpt-4o-mini', protocol: 'openai', temperature: 0.3, maxTokens: 1024 }

export function AI设置({ on提示 }: { on提示: (s: string) => void }) {
  const [连接, 设连接] = useState<连接[]>([])
  const [默认ID, 设默认ID] = useState('')
  const [草稿, 设草稿] = useState<typeof 空草稿 | null>(null)
  const [忙, 设忙] = useState('')
  const [模型选项, 设模型选项] = useState<string[]>([])
  const [生成提示, 设生成提示] = useState('一个 nginx 静态站点,端口 8080')
  const [生成结果, 设生成结果] = useState('')

  const 读 = async () => {
    try {
      const c = await api.AI连接列表()
      设连接(c.items || []); 设默认ID(c.defaultId || '')
    } catch { /* 忽略 */ }
  }
  useEffect(() => { void 读() }, [])

  async function 保存() {
    if (!草稿) return
    设忙('save')
    try {
      const r = await api.AI保存连接(草稿)
      on提示(r.message)
      设草稿(null); 设模型选项([])
      await 读()
    } catch (e) { on提示('保存失败: ' + (e as Error).message) }
    finally { 设忙('') }
  }

  async function 删除(id: string) {
    if (!window.confirm('删除这条 AI 连接?')) return
    设忙('del-' + id)
    try { const r = await api.AI删除连接(id); on提示(r.message); await 读() }
    catch (e) { on提示('删除失败: ' + (e as Error).message) }
    finally { 设忙('') }
  }

  async function 设默认(id: string) {
    try { const r = await api.AI设默认(id); on提示(r.message); await 读() }
    catch (e) { on提示('操作失败: ' + (e as Error).message) }
  }

  // 测试/拉模型既可用于草稿也可用于已存连接
  const 参数 = () => 草稿
    ? { baseUrl: 草稿.baseUrl, apiKey: 草稿.apiKey, model: 草稿.model }
    : undefined

  async function 测试(id?: string) {
    const data = id ? { id } : 参数()
    if (!data) return
    设忙('test-' + (id || 'draft'))
    try { const r = await api.AI测试(data); on提示(r.message); await 读() }
    catch (e) { on提示('测试失败: ' + (e as Error).message) }
    finally { 设忙('') }
  }

  async function 拉模型() {
    const data = 参数()
    if (!data) return
    设忙('models')
    try { const r = await api.AI模型列表(data); 设模型选项(r.models || []); on提示(`拉取到 ${r.count} 个模型`) }
    catch (e) { on提示('拉取模型失败: ' + (e as Error).message) }
    finally { 设忙('') }
  }

  async function 生成() {
    设忙('gen')
    try { const r = await api.AI生成编排({ prompt: 生成提示 }); 设生成结果(r.compose || ''); on提示('已生成 compose 草稿') }
    catch (e) { on提示('生成失败: ' + (e as Error).message) }
    finally { 设忙('') }
  }

  return <div>
    <div className="setting-hint" style={{ marginBottom: 10 }}>
      配置 OpenAI 兼容的模型端点(自建 Ollama / vLLM / OpenAI 均可)。密钥只存本地数据文件,列表不回传明文。
    </div>
    {连接.length === 0 && <div className="setting-hint" style={{ margin: '8px 0' }}>尚未添加连接</div>}
    {连接.map(c => <div key={c.id} className="history-row" style={{ alignItems: 'center' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: '.82rem', fontWeight: 700 }}>
          {c.name} {默认ID === c.id && <span className="chip chip-green">默认</span>}
          {c.verified && <span className="chip chip-blue" style={{ marginLeft: 4 }}>已测试</span>}
        </div>
        <div className="setting-hint mono" style={{ fontSize: '.7rem' }}>{c.model} · {c.baseUrl}</div>
      </div>
      {默认ID !== c.id && <button className="icon-btn is-blue" title="设为默认" disabled={!!忙}
        onClick={() => void 设默认(c.id)}><图标 名="勾选圆" 尺寸={13} /></button>}
      <button className="icon-btn is-blue" title="测试连通性" disabled={!!忙}
        onClick={() => void 测试(c.id)}><图标 名="刷新" 尺寸={13} /></button>
      <button className="icon-btn is-blue" title="编辑" disabled={!!忙}
        onClick={() => 设草稿({ id: c.id, name: c.name, baseUrl: c.baseUrl, apiKey: c.apiKey, apiKeySet: c.apiKeySet, model: c.model,
          protocol: c.protocol, temperature: c.temperature, maxTokens: c.maxTokens })}>
        <图标 名="扳手" 尺寸={13} /></button>
      <button className="icon-btn is-red" title="删除" disabled={!!忙}
        onClick={() => void 删除(c.id)}><图标 名="删除" 尺寸={13} /></button>
    </div>)}

    {草稿 ? <div className="form-field" style={{ marginTop: 10, padding: 10, background: 'var(--bg-soft)', borderRadius: 8 }}>
      <div className="form-label" style={{ marginBottom: 6 }}>{草稿.id ? '编辑连接' : '添加连接'}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <input className="input" placeholder="连接名称" value={草稿.name} onChange={e => 设草稿({ ...草稿, name: e.target.value })} />
        <input className="input" placeholder="模型" value={草稿.model} onChange={e => 设草稿({ ...草稿, model: e.target.value })} />
        <input className="input" style={{ gridColumn: '1 / -1' }} placeholder="服务地址 (到 /v1)" value={草稿.baseUrl}
          onChange={e => 设草稿({ ...草稿, baseUrl: e.target.value })} />
        <input className="input" style={{ gridColumn: '1 / -1' }} type="password" placeholder={草稿.apiKeySet ? '密钥已保存,留空保持不变' : 'API Key (可选)'} value={草稿.apiKey === '***' ? '' : 草稿.apiKey}
          onChange={e => 设草稿({ ...草稿, apiKey: e.target.value })} />
        <select className="input" value={草稿.protocol} onChange={e => 设草稿({ ...草稿, protocol: e.target.value })}>
          <option value="openai">OpenAI 兼容</option><option value="anthropic">Anthropic 兼容</option>
        </select>
      </div>
      {模型选项.length > 0 && <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        {模型选项.slice(0, 20).map(m => <button key={m} className="chip chip-gray" style={{ cursor: 'pointer', border: 0 }}
          onClick={() => 设草稿({ ...草稿, model: m })}>{m}</button>)}
      </div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => 设草稿(null)}>取消</button>
        <button className="btn" disabled={!!忙} onClick={() => void 拉模型()}>{忙 === 'models' ? '拉取中…' : '拉取模型'}</button>
        <button className="btn" disabled={!!忙} onClick={() => void 测试()}>{忙 === 'test-draft' ? '测试中…' : '测试'}</button>
        <button className="btn btn-primary" disabled={忙 === 'save'} onClick={() => void 保存()}>
          {忙 === 'save' ? '保存中…' : '保存'}</button>
      </div>
    </div>
      : <button className="btn" style={{ marginTop: 8 }} onClick={() => { 设草稿({ ...空草稿 }); 设模型选项([]) }}>
        <图标 名="加号" 尺寸={14} />添加连接
      </button>}

    {连接.length > 0 && <div className="form-field" style={{ marginTop: 14, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <div className="form-label">AI 生成 compose 草稿</div>
      <div className="setting-hint" style={{ marginBottom: 6 }}>用默认连接,把自然语言需求转成一份编排草稿</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input className="input" style={{ flex: 1 }} value={生成提示} onChange={e => 设生成提示(e.target.value)} placeholder="描述要部署的服务..." />
        <button className="btn btn-primary" disabled={忙 === 'gen'} onClick={() => void 生成()}>
          {忙 === 'gen' ? '生成中…' : '生成'}</button>
      </div>
      {生成结果 && <pre className="compose-view" style={{ maxHeight: 200, marginTop: 8 }}>{生成结果}</pre>}
    </div>}
  </div>
}