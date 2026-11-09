const t = '[REDACTED]'
const h = { Authorization: 'Bearer ' + t, 'User-Agent': 'dsh', Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }
// 重新触发 workflow_dispatch
const r = await fetch('https://api.github.com/repos/WJMA-GIT/dockerman/actions/workflows/ghcr.yml/dispatches', {
  method: 'POST', headers: h, body: JSON.stringify({ ref: 'main' }),
})
console.log('重触发:', r.status, (await r.text()).slice(0, 120))
// 列出最近 3 次 run
const lr = await fetch('https://api.github.com/repos/WJMA-GIT/dockerman/actions/runs?per_page=3', { headers: h })
const runs = await lr.json()
runs.workflow_runs.forEach(x => console.log('  ', x.id, x.head_sha.slice(0, 7), x.status, x.conclusion))