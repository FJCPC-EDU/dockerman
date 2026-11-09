const B = 'http://127.0.0.1:8080'
const j = (m, p, b) => fetch(B + p, {
  method: m, headers: b ? { 'Content-Type': 'application/json' } : {},
  body: b ? JSON.stringify(b) : undefined,
}).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }))

console.log('初始 KV:', JSON.stringify((await j('GET', '/api/settings/kv')).d))
await j('POST', '/api/settings/kv/theme', { value: 'violet' })
await j('POST', '/api/settings/kv/sidebar.hidden', { value: JSON.stringify({ tutorials: true }) })
console.log('写入后:', JSON.stringify((await j('GET', '/api/settings/kv')).d))
console.log('单键读取:', JSON.stringify((await j('GET', '/api/settings/kv/theme')).d))
await j('POST', '/api/settings/kv/sidebar.hidden', { value: '{}' })
console.log('已清理隐藏设置')