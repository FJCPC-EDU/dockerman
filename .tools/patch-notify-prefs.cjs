const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/设置.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('通知事件偏好')) { console.log('已打过补丁'); process.exit(0) }

c = c.replace(
  `  const [渠道草稿, 设渠道草稿] = useState<{ name: string; type: string; config: Record<string, string> } | null>(null)`,
  `  const [渠道草稿, 设渠道草稿] = useState<{ name: string; type: string; config: Record<string, string> } | null>(null)
  const [通知偏好, 设通知偏好] = useState<Record<string, boolean>>({ task_failed: true, image_update: false, deploy: false })`
)
// 载入偏好
c = c.replace(
  `    api.通知渠道().then(设渠道).catch(() => {})`,
  `    api.通知渠道().then(设渠道).catch(() => {})
    api.读取KV().then(kv => {
      try { 设通知偏好(JSON.parse(kv['notify.prefs'] || '{}')) } catch { /* 忽略 */ }
    }).catch(() => {})`
)
// 函数
c = c.replace(
  `  async function 保存渠道() {`,
  `  async function 切通知偏好(键: string) {
    const 新 = { ...通知偏好, [键]: !通知偏好[键] }
    设通知偏好(新)
    // 后端 notifyAll 用逗号分隔的事件名匹配
    const 启用 = Object.entries(新).filter(([, v]) => v).map(([k]) => k).join(',')
    await api.写KV('notify.prefs', 启用)
  }

  async function 保存渠道() {`
)
// 卡片内:在列表上方加偏好勾选
const 锚 = `          <div className="setting-hint" style={{ marginBottom: 8 }}>
            定时任务执行失败时会向所有启用的渠道推送消息
          </div>`
c = c.replace(锚, 锚 + `
          <div className="form-label" style={{ marginTop: 6 }}>通知事件偏好</div>
          {[{ k: 'task_failed', 名: '定时任务失败' }, { k: 'image_update', 名: '镜像可更新' }, { k: 'deploy', 名: '部署完成' }].map(x =>
            <label key={x.k} className="setting-row" style={{ cursor: 'pointer' }}>
              <div className="setting-label">{x.名}</div>
              <input type="checkbox" checked={!!通知偏好[x.k]}
                onChange={() => void 切通知偏好(x.k)} />
            </label>)}`)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')