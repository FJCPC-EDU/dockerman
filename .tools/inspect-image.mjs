// 读取 GHCR 上镜像的 OCI config,检查 CMD / ENTRYPOINT 是否为最新参数。
const repo = 'wjma-git/dockerman'
const tag = process.argv[2] || 'latest'

async function token() {
  const r = await fetch(`https://ghcr.io/token?scope=repository:${repo}:pull&service=ghcr.io`, { signal: AbortSignal.timeout(20000) })
  const j = await r.json()
  return j.token || j.access_token
}

const t = await token()
const H = { Authorization: `Bearer ${t}`, Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json' }

const mres = await fetch(`https://ghcr.io/v2/${repo}/manifests/${tag}`, { headers: H, signal: AbortSignal.timeout(20000) })
const manifest = await mres.json()
console.log(`tag=${tag} status=${mres.status} mediaType=${manifest.mediaType}`)

let digest
if (manifest.manifests) {
  const amd64 = manifest.manifests.find(m => m.platform?.architecture === 'amd64' && m.platform?.os === 'linux')
  console.log('平台:', manifest.manifests.map(m => `${m.platform?.os}/${m.platform?.architecture}`).join(', '))
  digest = amd64.digest
} else {
  digest = manifest.config.digest
}

// 若是 index,再取 amd64 的子清单拿 config
let configDigest
if (manifest.manifests) {
  const sub = await fetch(`https://ghcr.io/v2/${repo}/manifests/${digest}`, { headers: H, signal: AbortSignal.timeout(20000) })
  const subM = await sub.json()
  configDigest = subM.config.digest
} else {
  configDigest = manifest.config.digest
}

const cfg = await fetch(`https://ghcr.io/v2/${repo}/blobs/${configDigest}`, { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(20000) })
const cfgJson = await cfg.json()
const c = cfgJson.config || {}
console.log('Entrypoint:', JSON.stringify(c.Entrypoint))
console.log('Cmd       :', JSON.stringify(c.Cmd))
console.log('Created   :', cfgJson.created)
const cmd = JSON.stringify(c.Cmd || [])
const 缺project = !cmd.includes('-project-root')
const 有data = cmd.includes('-data')
console.log('\n结论:', 缺project ? '❌ 缺少 -project-root,容器会启动失败' : (有data ? '✓ 参数齐全(-project-root + -data)' : '✓ 有 -project-root'))