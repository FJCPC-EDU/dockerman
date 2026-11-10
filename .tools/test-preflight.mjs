const B = 'http://127.0.0.1:8080'
const pf = async c => {
  const r = await fetch(B + '/api/compose/preflight', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ compose: c }) })
  return r.json()
}
console.log('正常:', JSON.stringify(await pf('services:\n  web:\n    image: nginx:latest\n    ports:\n      - "8080:80"\n')))
console.log('端口冲突:', JSON.stringify(await pf('services:\n  a:\n    image: nginx\n    ports:\n      - "8080:80"\n  b:\n    image: alpine\n    ports:\n      - "8080:81"\n')).slice(0, 240))
console.log('空:', JSON.stringify(await pf('')))
console.log('无默认变量:', JSON.stringify(await pf('services:\n  web:\n    image: nginx\n    environment:\n      - KEY=${TOKEN}\n')).slice(0, 240))