// 写操作端到端:创建/清理等新接口与界面按钮联动。
const base = 'http://127.0.0.1:8080'
const engine = 'http://127.0.0.1:2375'
await fetch(engine + '/v1.44/_reseed', { method: 'POST' }).catch(() => {})
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`✓ ${n}`)) : (fail++, console.log(`✗ ${n} ${d}`))

async function req(method, path, body) {
  const r = await fetch(base + path, {
    method, headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
  const t = await r.text()
  let j = null
  try { j = JSON.parse(t) } catch { j = t }
  return { status: r.status, json: j, text: t }
}

// 1. 新建容器
let r = await req('POST', '/api/containers', { name: 'e2e-box', image: 'alpine:3.19', ports: ['18080:80'], env: ['TZ=Asia/Shanghai'], restart: 'unless-stopped' })
check('创建容器返回 201', r.status === 201 && r.json.id, `${r.status} ${r.text}`)
const 新ID = r.json.id
let list = (await req('GET', '/api/containers?all=true')).json
check('新容器出现在列表', list.some(c => c.Id === 新ID), JSON.stringify(list.map(c => c.Id)))

// 2. 镜像为空应 400
r = await req('POST', '/api/containers', { image: '' })
check('空镜像返回 400', r.status === 400, `${r.status}`)

// 3. 新建卷
r = await req('POST', '/api/volumes', { name: 'e2e-vol' })
check('创建数据卷返回 201', r.status === 201, `${r.status} ${r.text}`)
let vols = (await req('GET', '/api/volumes')).json
check('新卷出现在列表', vols.some(v => v.Name === 'e2e-vol'), JSON.stringify(vols.map(v => v.Name)))

// 4. 重复卷名应 409
r = await req('POST', '/api/volumes', { name: 'e2e-vol' })
check('重复卷名返回 409', r.status === 409, `${r.status}`)

// 5. 新建网络
r = await req('POST', '/api/networks', { name: 'e2e-net', subnet: '172.30.0.0/16', gateway: '172.30.0.1' })
check('创建网络返回 201', r.status === 201, `${r.status} ${r.text}`)
let nets = (await req('GET', '/api/networks')).json
check('新网络出现在列表', nets.some(n => n.Name === 'e2e-net'), JSON.stringify(nets.map(n => n.Name)))

// 6. 清理:已停止容器
const 前容器数 = (await req('GET', '/api/containers?all=true')).json.length
r = await req('POST', '/api/prune', { kind: 'containers' })
check('清理已停止容器返回 200', r.status === 200, `${r.status} ${r.text}`)
check('清理报告 deleted 字段', typeof r.json.deleted === 'number', JSON.stringify(r.json))
const 后容器数 = (await req('GET', '/api/containers?all=true')).json.length
check('清理后容器数减少', 后容器数 < 前容器数, `${前容器数} -> ${后容器数}`)

// 7. 清理各类型都能通
for (const kind of ['images', 'volumes', 'networks', 'build']) {
  r = await req('POST', '/api/prune', { kind })
  check(`清理类型 ${kind} 正常`, r.status === 200, `${r.status} ${r.text}`)
}

// 8. 非法清理类型
r = await req('POST', '/api/prune', { kind: 'nope' })
check('非法清理类型返回 400', r.status === 400, `${r.status}`)

console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)