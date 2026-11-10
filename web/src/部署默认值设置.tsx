import { useEffect, useState } from 'react'
import { api } from './api'
import { 图标 } from './icons'

// 部署默认值:对齐原项目 DeploymentDefaultsFields.vue,存 KV。
// 保存时若填了端口范围,同步写 ports.range,让端口分配/端口页立即生效。
type 默认值 = {
  puid: number; pgid: number; timezone: string
  mediaPath: string; photoPath: string; musicPath: string; comicPath: string; novelPath: string
  allowHost: boolean; autoPorts: boolean; portStart: number; portEnd: number
}

const 初始: 默认值 = {
  puid: 0, pgid: 0, timezone: 'Asia/Shanghai',
  mediaPath: '', photoPath: '', musicPath: '', comicPath: '', novelPath: '',
  allowHost: false, autoPorts: false, portStart: 55500, portEnd: 56000,
}

const 目录字段: { key: keyof 默认值; label: string; placeholder: string }[] = [
  { key: 'mediaPath', label: '媒体目录', placeholder: '/volume1/media' },
  { key: 'photoPath', label: '照片目录', placeholder: '/volume1/photo' },
  { key: 'musicPath', label: '音乐目录', placeholder: '/volume1/music' },
  { key: 'comicPath', label: '漫画目录', placeholder: '/volume1/comic' },
  { key: 'novelPath', label: '小说目录', placeholder: '/volume1/novel' },
]

export function 部署默认值设置({ on提示 }: { on提示: (s: string) => void }) {
  const [值, 设值] = useState<默认值>(初始)
  const [忙, 设忙] = useState(false)

  useEffect(() => {
    api.读取KV().then(kv => {
      try { if (kv['deployment.defaults']) 设值({ ...初始, ...JSON.parse(kv['deployment.defaults']) }) }
      catch { /* 忽略损坏的配置 */ }
    }).catch(() => {})
  }, [])

  const 改 = <K extends keyof 默认值>(k: K, v: 默认值[K]) => 设值(prev => ({ ...prev, [k]: v }))

  async function 保存() {
    let { portStart, portEnd } = 值
    portStart = Math.max(1, Math.min(65535, Number(portStart) || 1))
    portEnd = Math.max(1, Math.min(65535, Number(portEnd) || 65535))
    if (portStart > portEnd) { on提示('端口起点不能大于终点'); return }
    设忙(true)
    try {
      await api.写KV('deployment.defaults', JSON.stringify({ ...值, portStart, portEnd }))
      // 联动:把范围同步到端口页/端口分配使用的 key
      await api.写KV('ports.range', JSON.stringify({ start: portStart, end: portEnd }))
      on提示(`部署默认值已保存${值.autoPorts ? `,端口分配范围 ${portStart}-${portEnd}` : ''}`)
    } catch (e) { on提示('保存失败: ' + (e as Error).message) }
    finally { 设忙(false) }
  }

  async function 重置() {
    设值(初始)
    await api.写KV('deployment.defaults', JSON.stringify(初始))
    await api.写KV('ports.range', JSON.stringify({ start: 0, end: 65535 }))
    on提示('已重置为默认值')
  }

  return <div>
    <div className="setting-hint" style={{ marginBottom: 10 }}>
      部署应用商店模板或新建编排时使用的默认参数,保存在本地 KV。
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
      <label className="form-field"><span className="form-label">默认 PUID</span>
        <input className="input" type="number" min={0} value={值.puid} onChange={e => 改('puid', Number(e.target.value))} /></label>
      <label className="form-field"><span className="form-label">默认 PGID</span>
        <input className="input" type="number" min={0} value={值.pgid} onChange={e => 改('pgid', Number(e.target.value))} /></label>
      <label className="form-field"><span className="form-label">默认时区</span>
        <input className="input" value={值.timezone} onChange={e => 改('timezone', e.target.value)} placeholder="Asia/Shanghai" /></label>
    </div>
    <div className="form-label" style={{ marginTop: 8 }}>NAS 媒体目录(每类可多个,用 ; 分隔;留空不映射)</div>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
      {目录字段.map(f => <label className="form-field" key={f.key}><span className="form-label">{f.label}</span>
        <input className="input" value={值[f.key] as string} placeholder={f.placeholder}
          onChange={e => 改(f.key, e.target.value as 默认值[typeof f.key])} /></label>)}
    </div>
    <label className="setting-row" style={{ cursor: 'pointer', marginTop: 6 }}>
      <div className="setting-label">自动允许 Host 网络</div>
      <input type="checkbox" checked={值.allowHost} onChange={e => 改('allowHost', e.target.checked)} />
    </label>
    <label className="setting-row" style={{ cursor: 'pointer' }}>
      <div className="setting-label">自动分配端口</div>
      <input type="checkbox" checked={值.autoPorts} onChange={e => 改('autoPorts', e.target.checked)} />
    </label>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 6 }}>
      <label className="form-field"><span className="form-label">端口起点</span>
        <input className="input" type="number" min={1} max={65535} value={值.portStart} onChange={e => 改('portStart', Number(e.target.value))} /></label>
      <label className="form-field"><span className="form-label">端口终点</span>
        <input className="input" type="number" min={1} max={65535} value={值.portEnd} onChange={e => 改('portEnd', Number(e.target.value))} /></label>
    </div>
    <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
      <button className="btn" onClick={() => void 重置()}><图标 名="重放" 尺寸={13} />重置</button>
      <button className="btn btn-primary" disabled={忙} onClick={() => void 保存()}>
        {忙 ? '保存中…' : '保存部署默认值'}</button>
    </div>
  </div>
}