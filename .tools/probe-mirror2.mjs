const repo = 'wjma-git/dockerman'
const tags = ['sha-232d1e5', 'sha-bbf3913', 'latest']
for (const tag of tags) {
  let done = false
  for (let i = 0; i < 3 && !done; i++) {
    try {
      const tr = await fetch('https://ghcr.nju.edu.cn/token?scope=repository:' + repo + ':pull&service=ghcr.nju.edu.cn', { signal: AbortSignal.timeout(20000) })
      const tj = await tr.json().catch(() => ({}))
      const mr = await fetch('https://ghcr.nju.edu.cn/v2/' + repo + '/manifests/' + tag, {
        headers: { Authorization: 'Bearer ' + (tj.token || tj.access_token || ''), Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json' },
        signal: AbortSignal.timeout(40000),
      })
      console.log(tag, 'try' + i, '=>', mr.status, (mr.headers.get('docker-content-digest') || '').slice(0, 24))
      if (mr.ok) done = true
    } catch (e) { console.log(tag, 'try' + i, 'ERR', e.cause?.code || e.message) }
    if (!done) await new Promise(r => setTimeout(r, 8000))
  }
}