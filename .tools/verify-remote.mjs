const B = 'http://10.0.0.3:8081'
const s = await (await fetch(B + '/api/self-update')).json()
console.log('版本:', (s.revision || '').slice(0, 7))
const pf = await (await fetch(B + '/api/compose/preflight', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ compose: 'services:\n  web:\n    image: nginx\n    ports:\n      - "8080:80"\n' }),
})).json()
console.log('远端预检:', pf.valid, pf.services + '服务', pf.summary)
const c = await (await fetch(B + '/api/containers?all=true')).json()
const 引用 = new Set(c.map(x => x.ImageID))
const imgs = await (await fetch(B + '/api/images')).json()
const 候选 = imgs.filter(i => (i.RepoTags || []).some(t => t.includes('dockerman')) && !引用.has(i.Id))
for (const i of 候选) {
  const d = await fetch(B + '/api/images/' + encodeURIComponent(i.Id) + '?force=true', { method: 'DELETE' })
  console.log('删旧', i.Id.slice(0, 19), '=>', d.status)
}
const after = await (await fetch(B + '/api/images')).json()
console.log('剩余 dockerman:', after.filter(i => (i.RepoTags || []).some(t => t.includes('dockerman'))).map(i => i.RepoTags.join(',')).join(' | '))
console.log('其他服务镜像:', after.filter(i => (i.RepoTags || []).length > 0 && !(i.RepoTags || []).some(t => t.includes('dockerman'))).length,
  '| 容器', c.length, '| 残留', c.filter(x => /tmp-|updater|e2e/.test(x.Names?.[0] || '')).length)