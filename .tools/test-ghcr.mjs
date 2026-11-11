const B = 'http://127.0.0.1:8080'
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined, signal: AbortSignal.timeout(30000),
}).then(async r => ({ s: r.status, d: await r.text() }))
const 显示 = (label, r) => console.log(label, r.s, r.d.slice(0, 220).replace(/\n/g, ' | '))

// 关闭状态
await j('PUT', '/api/images/ghcr-acceleration', { enabled: false, mirror: '' })
let r = await j('GET', '/api/images/ghcr-acceleration')
显示('初始(关闭):', r)

// 非法地址
for (const bad of [
  { enabled: true, mirror: '' },
  { enabled: true, mirror: 'http://mirror.example.com' },
  { enabled: true, mirror: 'https://ghcr.io' },
  { enabled: true, mirror: 'https://mirror.example.com/path' },
  { enabled: true, mirror: 'https://u:p@mirror.example.com' },
]) {
  r = await j('PUT', '/api/images/ghcr-acceleration', bad)
  显示('拒绝 ' + bad.mirror + ':', r)
}

// 合法配置
r = await j('PUT', '/api/images/ghcr-acceleration', { enabled: true, mirror: 'https://ghcr.mirror.example.com/' })
显示('保存合法:', r)
r = await j('GET', '/api/images/ghcr-acceleration')
显示('读回预览:', r)

// 加速拉取 ghcr.io 镜像
r = await j('POST', '/api/images/pull', { image: 'ghcr.io/owner/app:latest' })
显示('加速拉取:', r)

// 检查是否打回原始 tag
r = await j('GET', '/api/images')
console.log('镜像列表:', r.d.slice(0, 400))

// 关闭
await j('PUT', '/api/images/ghcr-acceleration', { enabled: false, mirror: '' })
console.log('已恢复关闭状态')