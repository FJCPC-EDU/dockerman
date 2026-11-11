const repo = 'wjma-git/dockerman'
const tag = 'sha-d979bca'
for (const base of ['https://ghcr.io', 'https://ghcr.nju.edu.cn']) {
  try {
    const tr = await fetch(base + '/token?scope=repository:' + repo + ':pull&service=' + base.replace('https://', ''), { signal: AbortSignal.timeout(15000) })
    const tj = await tr.json().catch(() => ({}))
    const tok = tj.token || tj.access_token || ''
    const mr = await fetch(base + '/v2/' + repo + '/manifests/' + tag, {
      headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json' },
      signal: AbortSignal.timeout(20000),
    })
    let 说明 = ''
    if (mr.ok) {
      const body = await mr.json().catch(() => ({}))
      说明 = body.manifests ? `多架构清单, ${body.manifests.length} 个平台: ` + body.manifests.map(m => m.platform?.os + '/' + m.platform?.architecture).join(', ') : '单架构清单'
    }
    console.log(base, '=>', mr.status, (mr.headers.get('docker-content-digest') || '').slice(0, 26), 说明)
  } catch (e) { console.log(base, 'ERR', e.cause?.code || e.message) }
}