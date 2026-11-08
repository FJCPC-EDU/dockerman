// 用一次性 helper 容器重建远端 dockerman(镜像已在本地,无需再拉)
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
        echo "helper 启动";
        sleep 3;
        docker compose -p ${PROJECT} -f ${HOST_DIR}/${PROJECT}/docker-compose.yml up -d --force-recreate --pull never;
        echo "重建结束 $?"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - ${HOST_DIR}:${HOST_DIR}
`

async function req(method, path, body, timeout = 120000) {
  const r = await fetch(BASE + path, {
    method, headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  })
  return { status: r.status, text: await r.text() }
}

console.log('1) 创建 helper 项目')
let r = await req('POST', '/api/projects', { name: 'updater', compose })
console.log('   ', r.status, r.text.slice(0, 120))
if (r.status !== 201 && r.status !== 409) process.exit(1)

console.log('2) 启动 helper')
r = await req('POST', '/api/projects/updater/start', null, 180000)
console.log('   ', r.status, r.text.slice(0, 160))

console.log('3) 等待面板重建…')
const before = '5c99c05'
for (let i = 0; i < 45; i++) {
  await new Promise(s => setTimeout(s, 4000))
  try {
    const s = await (await fetch(BASE + '/api/self-update', { signal: AbortSignal.timeout(6000) })).json()
    const rev = (s.revision || '').slice(0, 7)
    if (rev && rev !== before) {
      console.log('✓ 已更新到', rev)
      // 清理 helper
      await req('DELETE', '/api/projects/updater')
      const c = await (await fetch(BASE + '/api/containers?all=true')).json()
      const up = c.filter(x => (x.Names || []).some(n => n.includes('dockerman-updater')))
      for (const x of up) await req('DELETE', `/api/containers/${x.Id}?force=true`)
      console.log('已清理 helper 项目与容器')
      process.exit(0)
    }
  } catch { }
}
console.log('✗ 未完成')
process.exit(1)