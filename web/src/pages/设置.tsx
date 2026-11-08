import { useEffect, useState } from 'react'
import { api } from '../api'
import { 图标 } from '../icons'

const 主题名 = ['forest', 'violet', 'amber', 'periwinkle', 'magenta', 'mocha', 'orchid', 'tangerine']
const 主题中文: Record<string, string> = {
  forest: '森林绿', violet: '紫罗兰', amber: '琥珀', periwinkle: '长春花',
  magenta: '品红', mocha: '摩卡', orchid: '兰花', tangerine: '橘橙',
}

export function 设置页() {
  const [地址, 设地址] = useState('')
  const [原始, 设原始] = useState('')
  const [版本, 设版本] = useState('')
  const [项目根, 设项目根] = useState('')
  const [错误, 设错误] = useState('')
  const [消息, 设消息] = useState('')
  const [主题, 设主题] = useState(() => document.documentElement.getAttribute('data-theme') || 'forest')
  const [更新信息, 设更新信息] = useState<{
    containerId: string; image: string; revision: string; project: string
    workingDir: string; configFile: string; canUpdate: boolean; reason?: string
  } | null>(null)
  const [更新中, 设更新中] = useState(false)

  useEffect(() => {
    api.读取设置().then(s => {
      设地址(s.engine); 设原始(s.engine); 设版本(s.apiVersion); 设项目根(s.projectRoot)
    }).catch(e => 设错误(e.message))
    api.自更新信息().then(设更新信息).catch(() => {})
  }, [])

  async function 保存() {
    设错误(''); 设消息('')
    try {
      const s = await api.保存设置(地址.trim())
      设地址(s.engine); 设原始(s.engine); 设版本(s.apiVersion); 设消息('引擎地址已更新并验证通过')
    } catch (e) { 设错误((e as Error).message) }
  }

  function 切主题() {
    const 下一个 = 主题名[(主题名.indexOf(主题) + 1) % 主题名.length]
    设主题(下一个)
    document.documentElement.setAttribute('data-theme', 下一个)
  }

  async function 自更新() {
    if (!window.confirm('将拉取最新镜像并重建本容器。页面会短暂断开,稍后刷新即可。继续吗?')) return
    设更新中(true); 设错误(''); 设消息('')
    try {
      const r = await api.自更新()
      设消息(r.message + '(约 10~30 秒后刷新页面)')
    } catch (e) {
      设错误((e as Error).message)
      设更新中(false)
    }
  }

  return <div className="page">
    {错误 && <div className="notice err">⚠ {错误}</div>}
    {消息 && <div className="notice ok">✓ {消息}</div>}
    <div className="settings-grid">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>引擎连接</h2>
          <div style={{ marginBottom: 10 }}>
            <div className="setting-label">Docker Engine 地址</div>
            <div className="setting-hint">保存前会先连接验证，验证失败不会修改当前配置</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="input" style={{ flex: 1 }} value={地址} onChange={e => 设地址(e.target.value)} placeholder="tcp://127.0.0.1:2375 或 unix:///var/run/docker.sock" />
            <button className="btn btn-primary" onClick={保存}>保存并验证</button>
          </div>
          <div className="setting-row" style={{ marginTop: 12 }}><div><div className="setting-label">当前连接</div><div className="setting-hint mono">{原始 || '未配置'}</div></div></div>
          <div className="setting-row"><div><div className="setting-label">API 版本</div><div className="setting-hint">{版本 || '-'}</div></div></div>
        </section>

        <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>编排项目</h2>
          <div className="setting-row">
            <div><div className="setting-label">项目根目录</div><div className="setting-hint">每个子文件夹里放一份 compose 即视为一个项目</div></div>
          </div>
          <div className="setting-row"><div><div className="setting-hint mono">{项目根 || '-'}</div></div></div>
          <div className="setting-row">
            <div><div className="setting-label">识别的文件名</div><div className="setting-hint">compose.yaml / compose.yml / docker-compose.yml / docker-compose.yaml</div></div>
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

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>外观</h2>
          <div className="setting-row">
            <div><div className="setting-label">主题配色</div><div className="setting-hint">当前:{主题中文[主题] || 主题}</div></div>
            <button className="btn" onClick={切主题}><图标 名="月亮" 尺寸={14} />切换</button>
          </div>
        </section>

        <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>版本更新</h2>
          {!更新信息
            ? <div className="setting-hint">读取部署信息…</div>
            : <>
              <div className="setting-row"><div><div className="setting-label">当前镜像</div><div className="setting-hint mono">{更新信息.image || '-'}</div></div></div>
              <div className="setting-row"><div><div className="setting-label">当前版本</div><div className="setting-hint mono">{更新信息.revision ? 更新信息.revision.slice(0, 7) : '未知'}</div></div></div>
              {更新信息.canUpdate
                ? <div className="setting-row">
                  <div><div className="setting-label">自更新</div><div className="setting-hint">拉取 latest 并重建容器</div></div>
                  <button className="btn btn-primary" disabled={更新中} onClick={自更新}>
                    <图标 名="下载" 尺寸={14} />{更新中 ? '更新中…' : '检查并更新'}
                  </button>
                </div>
                : <div className="setting-row">
                  <div><div className="setting-label">无法自更新</div><div className="setting-hint">{更新信息.reason}</div></div>
                </div>}
            </>}
        </section>
      </div>
    </div>
  </div>
}