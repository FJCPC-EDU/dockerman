import { useState } from 'react'
import type { FormEvent } from 'react'
import { api, 设认证令牌 } from './api'
import { 图标 } from './icons'

// 登录页:认证启用时,未登录/令牌失效时显示。对齐原项目 views/Login/index.vue。
export function 登录页({ 完成后 }: { 完成后: () => void }) {
  const [用户名, 设用户名] = useState('admin')
  const [密码, 设密码] = useState('')
  const [错误, 设错误] = useState('')
  const [忙, 设忙] = useState(false)

  async function 提交(e: FormEvent) {
    e.preventDefault()
    设错误(''); 设忙(true)
    try {
      const r = await api.登录(用户名, 密码)
      设认证令牌(r.token)
      完成后()
    } catch (err) { 设错误((err as Error).message) }
    finally { 设忙(false) }
  }

  return <div style={{
    minHeight: '100vh', display: 'grid', placeItems: 'center',
    background: 'var(--bg)', padding: 20,
  }}>
    <form className="card" onSubmit={提交} style={{
      width: 'min(400px, 100%)', padding: 28, display: 'flex', flexDirection: 'column', gap: 14,
    }} aria-label="登录">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <div className="stat-icon tone-green"><图标 名="容器" 尺寸={20} /></div>
        <div>
          <div style={{ fontSize: '1.15rem', fontWeight: 800 }}>Dockerman</div>
          <div className="setting-hint">请登录后继续</div>
        </div>
      </div>
      {错误 && <div className="notice err">⚠ {错误}</div>}
      <label className="form-field"><span className="form-label">用户名</span>
        <input className="input" value={用户名} onChange={e => 设用户名(e.target.value)} autoComplete="username" required /></label>
      <label className="form-field"><span className="form-label">密码</span>
        <input className="input" type="password" value={密码} onChange={e => 设密码(e.target.value)}
          autoComplete="current-password" required /></label>
      <button className="btn btn-primary" type="submit" disabled={忙 || !密码} style={{ width: '100%' }}>
        {忙 ? '登录中…' : '登录'}
      </button>
      <div className="setting-hint" style={{ textAlign: 'center' }}>
        登录认证为可选功能,默认关闭
      </div>
    </form>
  </div>
}