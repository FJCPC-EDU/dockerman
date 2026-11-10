// 镜像站故障时部署:用一次性 helper 容器(挂载 docker.sock 与项目目录)在 daemon 网络里
// 从官方 ghcr.io 拉取新镜像 → 补打镜像站同名 tag → 改 compose → 重建 dockerman。
// 全程只操作 dockerman 自己,不依赖镜像站,也不受面板 60 秒 HTTP 超时影响。
// 用法: node deploy-via-official.mjs <新tag>  例如 sha-232d1e5
const B = 'http://10.0.0.3:8081'
const TAG = process.argv[2] || ''
if (!/^sha-[0-9a-f]{7}$/.test(TAG)) { console.log('用法: node deploy-via-official.mjs sha-XXXXXXX'); process.exit(1) }
const OFFICIAL = 'ghcr.io/wjma-git/dockerman:' + TAG
const MIRROR = 'ghcr.nju.edu.cn/wjma-git/dockerman:' + TAG
const CFG = '/vol1/1000/Docker/测试/dockerman/docker-compose.yml'
const 睡 = ms => new Promise(r => setTimeout(r, ms))

const api = async (method, path, body, timeout = 120000) => {
  const r = await fetch(B + path, {
    method, headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  })
  const t = await r.text()
  let j = null; try { j = JSON.parse(t) } catch { j = t }
  return { status: r.status, data: j }
}

// 当前正在跑的镜像(helper 用它启动,本地一定有)
const 当前 = (await api('GET', '/api/self-update')).data
const NOW = 当前?.image || 'ghcr.nju.edu.cn/wjma-git/dockerman:latest'
const before = (当前?.revision || '').slice(0, 7)

// helper 脚本:全部在 daemon 侧完成
const 脚本 = [
  'set -e',
  'echo "[helper] 从官方源拉取"',
  'docker pull ' + OFFICIAL,
  'echo "[helper] 打镜像站同名 tag"',
  'docker tag ' + OFFICIAL + ' ' + MIRROR,
  'echo "[helper] 改 compose image 行"',
  "sed -i 's#image: .*dockerman:.*#image: " + MIRROR + "#' " + CFG,
  'echo "[helper] 重建 dockerman"',
  'docker compose -p dockerman -f ' + CFG + ' up -d --force-recreate --pull never dockerman',
  'echo "[helper] done"',
].join(' && ')

const helperCompose = `services:
  updater:
    image: ${NOW}
    container_name: dockerman-updater-official
    restart: "no"
    entrypoint: ["/bin/sh", "-c"]
    command:
      - |
        sleep 2;
        ${脚本}
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - /vol1/1000/Docker/测试:/vol1/1000/Docker/测试
`

console.log('[1] 创建 helper 项目')
await api('DELETE', '/api/projects/updater-official')
const c = await api('POST', '/api/projects', { name: 'updater-official', compose: helperCompose })
console.log('    ', c.status, JSON.stringify(c.data).slice(0, 100))
if (c.status !== 201) { console.log('✗ 创建 helper 失败,停止'); process.exit(1) }

console.log('[2] 启动 helper(后台执行拉取+重建,不阻塞等待结果)')
fetch(B + '/api/projects/updater-official/start', { method: 'POST', signal: AbortSignal.timeout(300000) })
  .then(r => r.text()).then(t => console.log('    start:', t.slice(0, 120)))
  .catch(e => console.log('    start 返回(可忽略):', e.message))

console.log('[3] 等待新版本上线(最长 10 分钟)…')
for (let i = 0; i < 60; i++) {
  await 睡(10000)
  const s = (await api('GET', '/api/self-update')).data
  const rev = (s?.revision || '').slice(0, 7)
  if (i % 3 === 0) console.log('    [' + i + '] 当前', rev, '(目标', TAG.slice(4) + ')')
  if (rev && rev !== before && rev === TAG.slice(4)) {
    console.log('✓ 已更新到', rev, '| 镜像', s.image)
    console.log('[4] 清理 helper 与旧 dockerman 镜像')
    await api('DELETE', '/api/projects/updater-official')
    // 重建后旧容器可能还没完全退出,等一会儿再读引用,避免旧镜像被误判为"在用"而没删
    await 睡(8000)
    const cs = (await api('GET', '/api/containers?all=true')).data
    const 引用 = new Set((Array.isArray(cs) ? cs : []).map(x => x.ImageID))
    for (const x of (Array.isArray(cs) ? cs : [])) {
      if ((x.Names || []).some(n => n.includes('dockerman-updater-official')))
        await api('DELETE', '/api/containers/' + x.Id + '?force=true')
    }
    const imgs = (await api('GET', '/api/images')).data
    for (const im of (Array.isArray(imgs) ? imgs : [])) {
      if ((im.RepoTags || []).some(t => t.includes('dockerman')) && !引用.has(im.Id)) {
        const d = await api('DELETE', '/api/images/' + encodeURIComponent(im.Id) + '?force=true')
        console.log('    删旧', im.Id.slice(0, 19), '=>', d.status)
      }
    }
    console.log('\n=== 部署完成 ===')
    process.exit(0)
  }
}
console.log('✗ 未检测到新版本;远端保持现状,待排查 helper 日志')
process.exit(1)