const B = 'http://127.0.0.1:8080'
await fetch(B + '/api/images/ghcr-acceleration', {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ enabled: true, mirror: 'https://ghcr.mirror.example.com' }),
})
const r = await fetch(B + '/api/images/pull', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ image: 'ghcr.io/owner/debugapp:v2' }),
})
console.log('拉取流全文:')
console.log(await r.text())
const imgs = await (await fetch(B + '/api/images')).json()
for (const i of imgs) {
  if ((i.RepoTags || []).some(t => t.includes('debugapp'))) console.log('debugapp RepoTags:', JSON.stringify(i.RepoTags))
}
await fetch(B + '/api/images/ghcr-acceleration', {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ enabled: false, mirror: '' }),
})