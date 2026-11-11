// 用面板自己的 compose 机制把新版本部署到 NAS:helper 容器写 compose(读写挂载后同路径可写)+ 重建。
// 关键:project-root 指向 /vol1/1000/Docker 同路径读写挂载,面板即可直接编辑你的 compose。
const B = 'http://10.0.0.3:8081'
const TAG = process.argv[2] || ''
if (!/^sha-[0-9a-f]{7}$/.test(TAG)) { console.log('用法: node deploy-nas.mjs sha-XXXXXXX'); process.exit(1) }
const CFG = '/vol1/1000/Docker/测试/dockerman/docker-compose.yml'
const IMG = `ghcr.nju.edu.cn/wjma-git/dockerman:${TAG}`
const 睡 = ms => new Promise(r => setTimeout(r, ms))
const api = async (m, p, body, timeout = 300000) => {
  const r = await fetch(B + p, {
    method: m, headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout),
  })
  const t = await r.text()
  let d = null; try { d = JSON.parse(t) } catch { d = t }
  return { status: r.status, data: d, text: t }
}

const compose = `services:
  dockerman:
    image: ${IMG}
    container_name: dockerman
    restart: unless-stopped
    ports:
      - "8081:8080"
    environment:
      TZ: Asia/Shanghai
      PROJECT_ROOT: /vol1/1000/Docker
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - ./data:/app/data
      - /etc/docker:/etc/docker
      - /vol1/1000/Docker:/vol1/1000/Docker
    command: ["-addr","0.0.0.0:8080","-engine","unix:///var/run/docker.sock","-web","/app/web/dist","-project-root","/vol1/1000/Docker","-data","/app/data"]
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:8080/api/health || exit 1"]
      interval: 30s
      timeout: 3s
      start_period: 5s
      retries: 3
`
const b64 = Buffer.from(compose, 'utf8').toString('base64')

const 当前 = (await api('GET', '/api/self-update')).data
const NOW = 当前?.image || IMG
const before = (当前?.revision || '').slice(0, 7)

// helper:写 compose(base64 解码,避免引号/变量插值) + compose config 校验 + 重建
const helper = `services:
  updater:
    image: ${NOW}
    container_name: dockerman-nas-deploy
    restart: "no"
    entrypoint: ["/bin/sh", "-c"]
    command:
      - |
        set -e;
        sleep 2;
        echo ${b64} | base64 -d > ${CFG}.new;
        mv ${CFG}.new ${CFG};
        docker compose -p dockerman -f ${CFG} config -q;
        docker compose -p dockerman -f ${CFG} up -d --force-recreate;
        echo deploy-done
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - /vol1/1000/Docker/测试:/vol1/1000/Docker/测试
`

console.log('[1] 创建 helper')
await api('DELETE', '/api/projects/nas-deploy')
const c = await api('POST', '/api/projects', { name: 'nas-deploy', compose: helper })
console.log('   ', c.status, JSON.stringify(c.data).slice(0, 90))
if (c.status !== 201) { console.log('✗ 创建失败'); process.exit(1) }

console.log('[2] 启动(后台执行)')
fetch(B + '/api/projects/nas-deploy/start', { method: 'POST', signal: AbortSignal.timeout(300000) })
  .then(r => r.text()).then(t => console.log('    start:', t.slice(0, 200)))
  .catch(e => console.log('    start:', e.message))

console.log('[3] 等待新版本上线…')
for (let i = 0; i < 60; i++) {
  await 睡(8000)
  try {
    const s = (await api('GET', '/api/self-update', null, 10000)).data
    const rev = (s?.revision || '').slice(0, 7)
    if (i % 4 === 0) console.log('   [' + i + ']', rev, '目标', TAG.slice(4))
    if (rev === TAG.slice(4)) {
      console.log('✓ 已上线', rev, '| 镜像', s.image)
      break
    }
  } catch { /* 重建期断开 */ }
  if (i === 59) { console.log('✗ 超时'); process.exit(1) }
}

console.log('[4] 清理 helper 与旧镜像')
await api('DELETE', '/api/projects/nas-deploy')
await 睡(6000)
const cs = (await api('GET', '/api/containers?all=true')).data || []
for (const x of cs) {
  if ((x.Names || []).some(n => n.includes('dockerman-nas-deploy')))
    await api('DELETE', '/api/containers/' + x.Id + '?force=true')
}
const 引用 = new Set(cs.map(x => x.ImageID))
for (const im of (await api('GET', '/api/images')).data || []) {
  if ((im.RepoTags || []).some(t => t.includes('dockerman')) && !引用.has(im.Id)) {
    const d = await api('DELETE', '/api/images/' + encodeURIComponent(im.Id) + '?force=true')
    console.log('    删旧', im.Id.slice(0, 19), '=>', d.status)
  }
}
console.log('\n=== 部署完成 ===')
process.exit(0)