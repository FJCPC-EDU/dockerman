const E = 'http://127.0.0.1:2375'
// 直接看引擎 inspect 一个已知引用名是否可行
const ref = 'ghcr.mirror.example.com/owner/app:latest'
const enc = encodeURIComponent(ref)
for (const path of ['/images/' + encodeURI(ref) + '/json', '/images/' + enc + '/json', '/images/' + ref + '/json']) {
  try {
    const r = await fetch(E + '/v1.44' + path, { signal: AbortSignal.timeout(4000) })
    console.log(path.slice(0, 60), '=>', r.status, (await r.text()).slice(0, 90))
  } catch (e) { console.log(path.slice(0, 60), 'ERR', e.cause?.code || e.message) }
}