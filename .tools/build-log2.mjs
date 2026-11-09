const t = '[REDACTED]'
const h = { Authorization: 'Bearer ' + t, 'User-Agent': 'dsh', Accept: 'application/vnd.github+json' }
const r = await fetch('https://api.github.com/repos/WJMA-GIT/dockerman/actions/runs/42673918814', { headers: h })
const run = await r.json()
console.log('run:', run.status, run.conclusion, run.html_url)
const jr = await fetch(run.jobs_url, { headers: h })
const jobs = await jr.json()
console.log('jobs:', jobs.total_count)
for (const job of jobs.jobs || []) {
  console.log('job:', job.name, job.status, job.conclusion, 'steps', job.steps?.length)
  for (const s of job.steps || []) console.log('   ', s.number, s.name, '=>', s.conclusion)
  const lr = await fetch('https://api.github.com/repos/WJMA-GIT/dockerman/actions/jobs/' + job.id + '/logs', { headers: h, redirect: 'manual' })
  console.log('   logs status', lr.status, 'loc', (lr.headers.get('location') || '').slice(0, 60))
  if (lr.status === 302 || lr.status === 301) {
    const txt = await (await fetch(lr.headers.get('location'))).text()
    const lines = txt.split('\n')
    console.log('   --- 末尾 40 行 ---')
    console.log(lines.slice(-40).join('\n'))
  }
}