// 对齐原项目 NAS 部署:给 dockerman 主容器补「宿主机项目根 → 同路径」只读挂载,
// 让容器标签里的 compose 路径(/vol1/1000/Docker/...)在容器内可读,解决 compose 404。
// 关键:command 块内零 `$` shell 变量(compose 会插值),awk 用 $$ 转义;全字面路径。
const B = 'http://10.0.0.3:8081'
const 睡 = ms => new Promise(r => setTimeout(r, ms))
const api = async (method, path, body, timeout = 300000) => {
  const r = await fetch(B + path, {
    method, headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout),
  })
  const t = await r.text()
  let d = null; try { d = JSON.parse(t) } catch { d = t }
  return { status: r.status, data: d }
}

const 当前 = (await api('GET', '/api/self-update')).data
const NOW = 当前?.image || 'ghcr.nju.edu.cn/wjma-git/dockerman:latest'

// 每行都不含会被 compose 吃掉的裸 $;awk 的 $0 写成 $$0
const 脚本 = [
  'set -e',
  'cp /vol1/1000/Docker/测试/dockerman/docker-compose.yml /vol1/1000/Docker/测试/dockerman/docker-compose.yml.bak',
  "if ! grep -q '/vol1/1000/Docker:/vol1/1000/Docker' /vol1/1000/Docker/测试/dockerman/docker-compose.yml.bak; then",
  "  awk '{ if (!f && $$0 ~ /^[[:space:]]*volumes:/) { print; print \"      - /vol1/1000/Docker:/vol1/1000/Docker:ro\"; f=1 } else { print } }' /vol1/1000/Docker/测试/dockerman/docker-compose.yml.bak > /vol1/1000/Docker/测试/dockerman/docker-compose.yml",
  'fi',
  'docker compose -p dockerman -f /vol1/1000/Docker/测试/dockerman/docker-compose.yml config -q',
  'docker compose -p dockerman -f /vol1/1000/Docker/测试/dockerman/docker-compose.yml up -d --force-recreate --pull never dockerman',
  'echo done',
].join('\n')

const helper = `services:
  updater:
    image: ${NOW}
    container_name: dockerman-nas-mount
    restart: "no"
    entrypoint: ["/bin/sh", "-c"]
    command:
      - |
        sleep 2;
        ${脚本.replace(/\n/g, '\n        ')}
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - /vol1/1000/Docker/测试:/vol1/1000/Docker/测试
`

console.log('[1] 创建 helper')
await api('DELETE', '/api/projects/nas-mount')
const c = await api('POST', '/api/projects', { name: 'nas-mount', compose: helper })
console.log('   ', c.status, JSON.stringify(c.data).slice(0, 100))
if (c.status !== 201) { console.log('✗ 创建失败'); process.exit(1) }

console.log('[2] 执行(后台)')
fetch(B + '/api/projects/nas-mount/start', { method: 'POST', signal: AbortSignal.timeout(300000) })
  .then(r => r.text()).then(t => console.log('    start:', t.slice(0, 260)))
  .catch(e => console.log('    start:', e.message))

console.log('[3] 等 compose 可读…')
for (let i = 0; i < 45; i++) {
  await 睡(10000)
  try {
    const cp = await api('GET', '/api/projects/dockerman/compose', null, 15000)
    if (cp.status === 200 && cp.data?.compose) {
      console.log('✓ compose 可读:', cp.data.compose.slice(0, 100).replace(/\n/g, ' | '))
      await api('DELETE', '/api/projects/nas-mount')
      for (const cc of ((await api('GET', '/api/containers?all=true')).data) || []) {
        if ((cc.Names || []).some(n => n.includes('dockerman-nas-mount')))
          await api('DELETE', '/api/containers/' + cc.Id + '?force=true')
      }
      console.log('\n=== NAS 挂载修复完成 ===')
      process.exit(0)
    }
    if (i % 3 === 0) console.log('   [' + i + ']', cp.status)
  } catch { /* 重建中断 */ }
}
console.log('✗ 未恢复,需检查 helper 输出')
process.exit(1)