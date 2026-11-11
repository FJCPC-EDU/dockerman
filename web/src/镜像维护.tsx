import { useEffect, useState } from 'react'
import { api } from './api'
import { 图标 } from './icons'

type 配置 = {
  path: string
  registryMirrors: string[] | null
  proxies: Record<string, string> | null
  effectiveMirrors: string[] | null
  writable: boolean
  reason?: string
  hint?: string
  readError?: string
}

// 镜像拉取维护:查看/编辑 Docker 的镜像加速地址与拉取代理。
export function 镜像维护弹窗({ 打开, 关闭, on提示 }: { 打开: boolean; 关闭: () => void; on提示: (s: string) => void }) {
  const [配置, 设配置] = useState<配置 | null>(null)
  const [错误, 设错误] = useState('')
  const [保存中, 设保存中] = useState(false)
  const [镜像, 设镜像] = useState('')
  const [http代理, 设HTTP代理] = useState('')
  const [https代理, 设HTTPS代理] = useState('')
  const [no代理, 设No代理] = useState('')
  const [测速结果, 设测速结果] = useState<Record<string, { status: string; latencyMs: number; httpStatus?: number; error?: string }>>({})
  const [测速中, 设测速中] = useState('')
  const [GHCR启用, 设GHCR启用] = useState(false)
  const [GHCR源, 设GHCR源] = useState('')
  const [GHCR预览, 设GHCR预览] = useState<{ before: string; after: string } | null>(null)
  const [GHCR保存中, 设GHCR保存中] = useState(false)

  useEffect(() => {
    if (!打开) return
    设错误('')
    api.读取镜像配置().then(c => {
      设配置(c)
      设镜像(((c.registryMirrors ?? []).length ? c.registryMirrors! : (c.effectiveMirrors ?? [])).join('\n'))
      设HTTP代理(c.proxies?.['http-proxy'] ?? '')
      设HTTPS代理(c.proxies?.['https-proxy'] ?? '')
      设No代理(c.proxies?.['no-proxy'] ?? '')
    }).catch(e => 设错误(e.message))
    api.读GHCR加速().then(c => {
      设GHCR启用(c.enabled); 设GHCR源(c.mirror); 设GHCR预览(c.resolvePreview)
    }).catch(() => {})
  }, [打开])

  if (!打开) return null

  async function 测速(u: string) {
    if (!u.trim()) return
    设测速中(u)
    try {
      const r = await api.镜像源测速(u.trim())
      设测速结果(prev => ({ ...prev, [u]: { status: r.status, latencyMs: r.latencyMs, httpStatus: r.httpStatus, error: r.error } }))
    } catch (e) {
      设测速结果(prev => ({ ...prev, [u]: { status: '失败', latencyMs: 0, error: (e as Error).message } }))
    } finally { 设测速中('') }
  }

  async function 保存GHCR() {
    设GHCR保存中(true); 设错误('')
    try {
      const r = await api.保存GHCR加速({ enabled: GHCR启用, mirror: GHCR源 })
      on提示(r.message)
      const c = await api.读GHCR加速()
      设GHCR预览(c.resolvePreview)
    } catch (e) { 设错误((e as Error).message) } finally { 设GHCR保存中(false) }
  }

  async function 保存() {
    设保存中(true); 设错误('')
    try {
      const r = await api.保存镜像配置({
        registryMirrors: 镜像.split('\n').map(s => s.trim()).filter(Boolean),
        proxies: { 'http-proxy': http代理.trim(), 'https-proxy': https代理.trim(), 'no-proxy': no代理.trim() },
      })
      on提示(r.message)
      关闭()
    } catch (e) { 设错误((e as Error).message) } finally { 设保存中(false) }
  }

  return <div className="modal-mask" onClick={关闭}>
    <div className="modal" style={{ width: 'min(640px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="镜像拉取维护">
      <div className="modal-head">
        <h3 className="modal-title">镜像拉取维护</h3>
        <button className="icon-btn" onClick={关闭} title="关闭">✕</button>
      </div>
      <div className="modal-body">
        {错误 && <div className="notice err">⚠ {错误}</div>}
        {配置?.readError && <div className="notice err">读取 daemon.json 失败:{配置.readError}</div>}

        <div className="info-card" style={{ marginBottom: 0 }}>
          <div className="info-card-title">当前生效的镜像加速(来自引擎)</div>
          {配置?.effectiveMirrors?.length
            ? 配置.effectiveMirrors.map((m, i) => {
                const r = 测速结果[m]
                return <div className="info-row" key={i}>
                  <span className="info-k">MIRROR</span>
                  <span className="info-v" style={{ flex: 1 }}>{m}</span>
                  {r && <span className={`chip ${r.status === '可用' ? 'chip-green' : 'chip-red'}`} title={r.error}>
                    {测速中 === m ? '检测中…' : `${r.status} ${r.latencyMs}ms`}</span>}
                  <button className="icon-btn is-blue" title="测速" disabled={测速中 === m} onClick={() => void 测速(m)}>
                    <图标 名="刷新" 尺寸={12} /></button>
                </div>
              })
            : <div className="info-row"><span className="info-k">MIRROR</span><span className="info-v">未配置(直连 Docker Hub)</span></div>}
          <div className="info-row"><span className="info-k">FILE</span><span className="info-v">{配置?.path || '-'}</span></div>
        </div>

        {!配置?.writable && <div className="notice err" style={{ marginTop: 0 }}>
          ⚠ 当前不可就地修改:{配置?.reason || '未知原因'}
          <div style={{ marginTop: 4, fontSize: '.72rem' }}>{配置?.hint}</div>
        </div>}

        <label className="form-field">
          <span className="form-label">镜像加速地址</span>
          <textarea className="input" rows={3} value={镜像} onChange={e => 设镜像(e.target.value)}
            placeholder={'每行一个,例如\nhttps://docker.mirrors.ustc.edu.cn'} disabled={!配置?.writable} />
          <span className="form-hint">写入 daemon.json 的 registry-mirrors,重启 Docker 后生效</span>
          {镜像.split('\n').map(s => s.trim()).filter(Boolean).length > 0 && <div style={{ marginTop: 6 }}>
            {镜像.split('\n').map(s => s.trim()).filter(Boolean).map((m, i) => {
              const r = 测速结果[m]
              return <div className="info-row" key={i}>
                <span className="info-v" style={{ flex: 1 }}>{m}</span>
                {r && <span className={`chip ${r.status === '可用' ? 'chip-green' : 'chip-red'}`} title={r.error}>
                  {r.status} {r.latencyMs}ms</span>}
                <button className="icon-btn is-blue" title="测速" disabled={测速中 === m} onClick={() => void 测速(m)}>
                  <图标 名="刷新" 尺寸={12} /></button>
              </div>
            })}
          </div>}
        </label>

        <div className="info-card" style={{ marginBottom: 0, marginTop: 12 }}>
          <div className="info-card-title">GHCR 加速(仅作用于 ghcr.io 镜像,无需重启 Docker)</div>
          <label className="setting-row" style={{ cursor: 'pointer' }}>
            <div className="setting-label">启用 GHCR 加速</div>
            <input type="checkbox" checked={GHCR启用} onChange={e => 设GHCR启用(e.target.checked)} />
          </label>
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <input className="input" style={{ flex: 1 }} value={GHCR源} onChange={e => 设GHCR源(e.target.value)}
              placeholder="https://ghcr 加速源域名" aria-label="GHCR 加速源" />
            <button className="btn btn-primary" disabled={GHCR保存中} onClick={() => void 保存GHCR()}>
              {GHCR保存中 ? '保存中…' : '保存 GHCR 设置'}</button>
          </div>
          <div className="setting-hint" style={{ marginTop: 6 }}>
            拉取 ghcr.io 镜像时自动改用加速源,成功后保留原始 ghcr.io 标签。仅支持公开镜像,私有镜像请关闭。
          </div>
          {GHCR预览 && <div className="info-row" style={{ marginTop: 6 }}>
            <span className="info-k">改写预览</span>
            <span className="info-v mono" style={{ flex: 1, fontSize: '.7rem' }}>{GHCR预览.before} → {GHCR预览.after}</span>
          </div>}
        </div>

        <div className="form-label" style={{ marginTop: 12 }}>拉取代理</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label className="form-field"><span className="form-label">HTTP 代理</span>
            <input className="input" value={http代理} onChange={e => 设HTTP代理(e.target.value)} placeholder="http://127.0.0.1:7890" disabled={!配置?.writable} /></label>
          <label className="form-field"><span className="form-label">HTTPS 代理</span>
            <input className="input" value={https代理} onChange={e => 设HTTPS代理(e.target.value)} placeholder="http://127.0.0.1:7890" disabled={!配置?.writable} /></label>
        </div>
        <label className="form-field"><span className="form-label">不走代理的地址</span>
          <input className="input" value={no代理} onChange={e => 设No代理(e.target.value)} placeholder="localhost,127.0.0.1,.internal" disabled={!配置?.writable} /></label>
      </div>
      <div className="modal-foot">
        <button className="btn" onClick={关闭}>关闭</button>
        <button className="btn btn-primary" disabled={!配置?.writable || 保存中} onClick={保存}>
          {保存中 ? '保存中…' : '保存到 daemon.json'}
        </button>
      </div>
    </div>
  </div>
}