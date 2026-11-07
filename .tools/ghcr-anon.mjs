// 匿名访问 GHCR 清单:验证镜像是否公开(不带任何 token)。
const repo = 'wjma-git/dockerman', tag = 'latest'
const tokenRes = await fetch(`https://ghcr.io/token?scope=repository:${repo}:pull&service=ghcr.io`, { signal: AbortSignal.timeout(20000) })
const tokenBody = await tokenRes.json()
const token = tokenBody.token || tokenBody.access_token || ''
const res = await fetch(`https://ghcr.io/v2/${repo}/manifests/${tag}`, {
  headers: {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json',
  },
  signal: AbortSignal.timeout(20000),
})
console.log('匿名拉取状态:', res.status)
console.log('结论:', res.ok ? '镜像公开,任何人可匿名拉取' : '镜像仍为私有,需要登录')
if (res.ok) {
  const j = await res.json()
  console.log('清单类型:', j.mediaType || '(未标注)', '平台数:', (j.manifests || []).length)
}
