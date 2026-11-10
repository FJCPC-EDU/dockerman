import { useState } from 'react'
import { api } from './api'
import { 图标 } from './icons'

// 对齐原项目 AiGenerateDialog.vue:快速模板 + AI 生成 Compose,结果回填编辑框。
const 模板: { key: string; name: string; 内容: string }[] = [
  { key: 'nginx', name: 'Nginx', 内容: `services:
  web:
    image: nginx:alpine
    ports:
      - "8080:80"
    restart: unless-stopped
` },
  { key: 'mysql', name: 'MySQL', 内容: `services:
  db:
    image: mysql:8
    environment:
      MYSQL_ROOT_PASSWORD: \${MYSQL_ROOT_PASSWORD:-changeme}
      TZ: Asia/Shanghai
    volumes:
      - db-data:/var/lib/mysql
    ports:
      - "3306:3306"
    restart: unless-stopped
volumes:
  db-data:
` },
  { key: 'redis', name: 'Redis', 内容: `services:
  cache:
    image: redis:7-alpine
    command: redis-server --appendonly yes
    volumes:
      - redis-data:/data
    ports:
      - "6379:6379"
    restart: unless-stopped
volumes:
  redis-data:
` },
  { key: 'wordpress', name: 'WordPress', 内容: `services:
  wordpress:
    image: wordpress:latest
    environment:
      WORDPRESS_DB_HOST: db
      WORDPRESS_DB_USER: wordpress
      WORDPRESS_DB_PASSWORD: \${DB_PASSWORD:-changeme}
      WORDPRESS_DB_NAME: wordpress
    ports:
      - "8080:80"
    depends_on: [db]
    restart: unless-stopped
  db:
    image: mysql:8
    environment:
      MYSQL_ROOT_PASSWORD: \${DB_ROOT_PASSWORD:-changeme}
      MYSQL_DATABASE: wordpress
      MYSQL_USER: wordpress
      MYSQL_PASSWORD: \${DB_PASSWORD:-changeme}
    volumes:
      - db-data:/var/lib/mysql
    restart: unless-stopped
volumes:
  db-data:
` },
]

export function 编排AI生成弹窗({ 当前compose, 关闭, 采用 }: {
  当前compose: string; 关闭: () => void; 采用: (compose: string) => void
}) {
  const [提示, 设提示] = useState('部署一个 n8n 加 postgres,数据持久化到命名卷,映射 5678 端口,时区 Asia/Shanghai')
  const [参考现有, 设参考现有] = useState(true)
  const [生成中, 设生成中] = useState(false)
  const [消息, 设消息] = useState('')

  async function 生成() {
    if (!提示.trim() || 生成中) return
    设生成中(true); 设消息('')
    try {
      const full = 参考现有 && 当前compose.trim()
        ? `参考以下现有 compose 结构进行修改/扩展:\n${当前compose}\n\n需求:${提示}`
        : 提示
      const r = await api.AI生成编排({ prompt: full })
      if (r.compose) 采用(r.compose)
      设消息('已生成,可在编辑器里预检后保存')
    } catch (e) { 设消息('生成失败: ' + (e as Error).message) }
    finally { 设生成中(false) }
  }

  return <div className="modal-mask" onClick={关闭}>
    <div className="modal" style={{ width: 'min(720px, 100%)' }} onClick={e => e.stopPropagation()}
      role="dialog" aria-modal="true" aria-label="AI 生成与模板">
      <div className="modal-head">
        <h3 className="modal-title">AI 生成与模板</h3>
        <button className="icon-btn" onClick={关闭} title="关闭">✕</button>
      </div>
      <div className="modal-body">
        <div className="form-label" style={{ marginBottom: 6 }}><图标 名="文件" 尺寸={13} /> 快速模板(点击填充编辑框)</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 12 }}>
          {模板.map(t => <button key={t.key} className="btn" style={{ flexDirection: 'column', padding: '10px 6px', gap: 4 }}
            onClick={() => { 采用(t.内容); 关闭() }} title={'插入 ' + t.name + ' 模板'}>
            <图标 名="容器" 尺寸={18} /><span style={{ fontSize: '.76rem' }}>{t.name}</span>
          </button>)}
        </div>
        <div className="form-label" style={{ marginBottom: 6 }}>AI 生成 Compose</div>
        <textarea className="input" rows={5} value={提示} onChange={e => 设提示(e.target.value)}
          placeholder="描述要部署的服务..." />
        <label className="setting-row" style={{ cursor: 'pointer', marginTop: 6 }}>
          <div className="setting-label">参考当前 Compose</div>
          <input type="checkbox" checked={参考现有} onChange={e => 设参考现有(e.target.checked)} />
        </label>
        {消息 && <div className={/失败|错误/.test(消息) ? 'notice err' : 'notice ok'} style={{ marginTop: 8 }}>{消息}</div>}
      </div>
      <div className="modal-foot">
        <button className="btn" onClick={关闭}>关闭</button>
        <button className="btn btn-primary" disabled={生成中 || !提示.trim()} onClick={() => void 生成()}>
          <图标 名="火箭" 尺寸={13} />{生成中 ? '生成中…' : '生成并填充'}
        </button>
      </div>
    </div>
  </div>
}