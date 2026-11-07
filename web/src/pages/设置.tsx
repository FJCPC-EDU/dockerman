import { useEffect, useState } from 'react'
import { api } from '../api'
import { 图标 } from '../icons'

export function 设置页() {
  const [地址, 设地址] = useState('')
  const [原始, 设原始] = useState('')
  const [版本, 设版本] = useState('')
  const [错误, 设错误] = useState('')
  const [消息, 设消息] = useState('')
  const [主题, 设主题] = useState(0)

  useEffect(() => {
    api.读取设置().then(s => { 设地址(s.engine); 设原始(s.engine); 设版本(s.apiVersion) }).catch(e => 设错误(e.message))
  }, [])

  async function 保存() {
    设错误(''); 设消息('')
    try {
      const s = await api.保存设置(地址.trim())
      设地址(s.engine); 设原始(s.engine); 设版本(s.apiVersion); 设消息('引擎地址已更新并验证通过')
    } catch (e) { 设错误((e as Error).message) }
  }

  return <div className="page">
    {错误 && <div className="notice err">⚠ {错误}</div>}
    {消息 && <div className="notice ok">✓ {消息}</div>}
    <div className="settings-grid">
      <section className="card setting-card">
        <h2 className="section-title" style={{ marginBottom: 10 }}>引擎连接</h2>
        <div className="setting-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 8 }}>
          <div>
            <div className="setting-label">Docker Engine 地址</div>
            <div className="setting-hint">保存前会先连接验证，验证失败不会修改当前配置</div>
          </div>
          <div style={{ display: 'flex', gap: 8, width: '100%' }}>
            <input className="input" style={{ flex: 1 }} value={地址} onChange={e => 设地址(e.target.value)} placeholder="tcp://127.0.0.1:2375 或 unix:///var/run/docker.sock" />
            <button className="btn btn-primary" onClick={保存}>保存并验证</button>
          </div>
        </div>
        <div className="setting-row"><div><div className="setting-label">当前地址</div><div className="setting-hint">{原始 || '未配置'}</div></div></div>
        <div className="setting-row"><div><div className="setting-label">API 版本</div><div className="setting-hint">{版本 || '-'}</div></div></div>
      </section>
      <section className="card setting-card">
        <h2 className="section-title" style={{ marginBottom: 10 }}>外观</h2>
        <div className="setting-row">
          <div><div className="setting-label">主题配色</div><div className="setting-hint">切换侧边栏强调色</div></div>
          <button className="btn" onClick={() => { 设主题(主题 + 1); document.documentElement.setAttribute('data-theme', ['forest', 'violet', 'amber', 'periwinkle', 'magenta', 'mocha', 'orchid', 'tangerine'][(主题 + 1) % 8]) }}>
            <图标 名="月亮" 尺寸={14} />切换
          </button>
        </div>
        <div className="setting-row">
          <div><div className="setting-label">侧边栏</div><div className="setting-hint">折叠后仅显示图标</div></div>
          <button className="btn"><图标 名="左箭头" 尺寸={14} />折叠</button>
        </div>
      </section>
      <section className="card setting-card">
        <h2 className="section-title" style={{ marginBottom: 10 }}>关于</h2>
        <div className="setting-row"><div className="setting-label">名称</div><div className="setting-hint">Dockerman</div></div>
        <div className="setting-row"><div className="setting-label">后端</div><div className="setting-hint">Go</div></div>
        <div className="setting-row"><div className="setting-label">前端</div><div className="setting-hint">TypeScript + React</div></div>
        <div className="setting-row"><div className="setting-label">界面语言</div><div className="setting-hint">简体中文</div></div>
      </section>
    </div>
  </div>
}