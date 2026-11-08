// 通过一次性 helper 容器安全地重建远端 dockerman 容器。
const BASE = 'http://10.0.0.3:8081'
const PROJECT = 'dockerman'
const HOST_DIR = '/vol1/1000/Docker/测试'
const IMAGE = 'ghcr.nju.edu.cn/wjma-git/dockerman:latest'

const compose = `services:
  updater:
    image: ${IMAGE}
    container_name: dockerman-updater
    restart: "no"
    entrypoint: ["/bin/sh", "-c"]
    command:
      - |
        echo "helper 启动,等待 3 秒让面板先响应";
        sleep 3;
        docker compose -p ${PROJECT} -f ${HOST_DIR}/${PROJECT}/docker-compose.yml up -d --force-recreate;
        echo "重建结束,退出码 $?"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - ${HOST_DIR}:${HOST_DIR}
`

async function req(method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120000),
  })
  const t = await r.text()
  let j = null
  try { j = JSON.parse(t) } catch { j = t }
  return { status: r.status, json: j, text: t }
}

console.log('1) 创建 updater 项目')
let r = await req('POST', '/api/projects', { name: 'updater', compose })
console.log('   ', r.status, typeof r.json === 'object' ? r.json.name || r.json.error : r.text)
if (r.status !== 201 && r.status !== 409) {
  console.log('创建失败,中止')
  process.exit(1)
}

console.log('2) 启动 helper(它会在 3 秒后重建 dockerman)')
r = await req('POST', '/api/projects/updater/start')
console.log('   ', r.status, typeof r.json === 'object' ? (r.json.message || r.json.error) : r.text)

console.log('3) 等待面板重启…')
let ok = false
for (let i = 0; i < 40; i++) {
  await new Promise(s => setTimeout(s, 3000))
  try {
    const h = await fetch(BASE + '/api/health', { signal: AbortSignal.timeout(5000) })
    const j = await h.json()
    if (j.ok) {
      // 版本变了才算真更新
      const c = await (await fetch(BASE + '/api/containers?all=true', { signal: AbortSignal.timeout(8000) })).json()
      const self = c.find(x => (x.Names || []).some(n => n.includes('dockerman')))
      const rev = (self?.Labels?.['org.opencontainers.image.revision'] || '').slice(0, 7)
      console.log(`   [${i}] 在线,当前 revision=${rev}`)
      if (rev && rev !== 'd83c2f7') { ok = true; break }
    }
  } catch {
    if (i % 5 === 0) console.log(`   [${i}] 暂时不可达(重建中)`)
  }
}

console.log(ok ? '\n✓ 更新完成' : '\n✗ 未检测到新版本,请手动执行更新命令')
process.exit(ok ? 0 : 1)