import { useEffect, useState } from 'react'
import { api } from './api'
import { 图标 } from './icons'

type 仓库 = { name: string; url: string; username: string; password: string; passwordSet: boolean; isDefault: boolean }

const 空行 = (): 仓库 => ({ name: '', url: '', username: '', password: '', passwordSet: false, isDefault: false })

export function 镜像仓库设置({ on提示 }: { on提示: (s: string) => void }) {
  const [列表, 设列表] = useState<仓库[]>([])
  const [忙, 设忙] = useState(false)

  const 读 = async () => {
    try {
      const r = await api.镜像仓库列表()
      设列表((r.registries || []).map(x => ({ ...x, password: '' })))
    } catch { /* 忽略 */ }
  }
  useEffect(() => { void 读() }, [])

  const 改 = (i: number, patch: Partial<仓库>) => 设列表(prev => prev.map((x, j) => j === i ? { ...x, ...patch } : x))

  async function 保存() {
    设忙(true)
    try {
      const r = await api.保存镜像仓库(列表.map(x => ({
        name: x.name.trim() || x.url.trim(), url: x.url.trim(), username: x.username.trim(),
        password: x.password || (x.passwordSet ? '***' : ''), // 已有密码未改则保留
      })))
      on提示(r.message)
      await 读()
    } catch (e) { on提示('保存失败: ' + (e as Error).message) }
    finally { 设忙(false) }
  }

  return <div>
    <div className="setting-hint" style={{ marginBottom: 10 }}>
      私有镜像仓库凭据(仅存本地)。列表不回传密码;编辑时留空表示保留原密码。
    </div>
    {列表.length === 0 && <div className="setting-hint" style={{ margin: '8px 0' }}>还没有配置私有仓库</div>}
    {列表.map((r, i) => <div key={i} className="form-field" style={{ padding: 10, background: 'var(--bg-soft)', borderRadius: 8, marginBottom: 8 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <input className="input" placeholder="名称" value={r.name} onChange={e => 改(i, { name: e.target.value })} />
        <input className="input" placeholder="地址 registry.example.com" value={r.url} onChange={e => 改(i, { url: e.target.value })} />
        <input className="input" placeholder="用户名(可选)" value={r.username} onChange={e => 改(i, { username: e.target.value })} />
        <input className="input" type="password" placeholder={r.passwordSet ? '密码已保存,留空保留' : '密码(可选)'} value={r.password}
          onChange={e => 改(i, { password: e.target.value })} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
        {r.isDefault && <span className="chip chip-green">默认</span>}
        <span className="setting-hint" style={{ flex: 1 }}>{r.url}</span>
        <button className="icon-btn is-red" title="移除" onClick={() => 设列表(prev => prev.filter((_, j) => j !== i))}>
          <图标 名="删除" 尺寸={13} /></button>
      </div>
    </div>)}
    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
      <button className="btn" onClick={() => 设列表(prev => [...prev, 空行()])}>
        <图标 名="加号" 尺寸={14} />添加仓库
      </button>
      <button className="btn btn-primary" disabled={忙} onClick={() => void 保存()}>
        {忙 ? '保存中…' : '保存仓库配置'}
      </button>
    </div>
  </div>
}