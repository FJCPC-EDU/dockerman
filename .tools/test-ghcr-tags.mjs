const B = 'http://127.0.0.1:8080'
// 重新开启加速并拉取一次
await fetch(B + '/api/images/ghcr-acceleration', {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ enabled: true, mirror: 'https://ghcr.mirror.example.com' }),
})
await fetch(B + '/api/images/pull', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ image: 'ghcr.io/owner/app:latest' }),
})
const imgs = await (await fetch(B + '/api/images')).json()
for (const i of imgs) {
  if ((i.RepoTags || []).some(t => t.includes('owner/app'))) {
    console.log('镜像 ID:', i.Id, '\n  全部 RepoTags:', JSON.stringify(i.RepoTags))
  }
}
await fetch(B + '/api/images/ghcr-acceleration', {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ enabled: false, mirror: '' }),
})
console.log('已恢复关闭状态')