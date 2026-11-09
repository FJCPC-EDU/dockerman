const t = '[REDACTED]'
const h = { Authorization: 'Bearer ' + t, 'User-Agent': 'dsh', Accept: 'application/vnd.github+json' }
const r = await fetch('https://api.github.com/repos/WJMA-GIT/dockerman/actions/runs/42673918814/jobs', { headers: h })
const j = await r.json()
for (const job of j.jobs || []) {
  console.log('job', job.name, job.conclusion)
  for (const s of job.steps || []) console.log('  ', s.name, '=>', s.conclusion)
  if (job.conclusion === 'failure') {
    const lr = await fetch('https://api.github.com/repos/WJMA-GIT/dockerman/actions/jobs/' + job.id + '/logs', { headers: h, redirect: 'manual' })
    if (lr.status === 302) {
      const txt = await (await fetch(lr.headers.get('location'))).text()
      console.log('--- 日志尾部 ---')
      console.log(txt.split('\n').filter(l => /error|Error|failed|ERROR|#\d+/.test(l)).slice(-25).join('\n'))
    }
  }
}