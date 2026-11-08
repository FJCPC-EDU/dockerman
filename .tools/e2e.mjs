// 端到端检查:直接打真实运行的 dockerman.exe 的 HTTP 接口。
const base = 'http://127.0.0.1:8080'
const engineBase = 'http://127.0.0.1:2375'
// 每次运行前重置测试引擎,避免上一次测试的数据污染
await fetch(engineBase + '/v1.44/_reseed', { method: 'POST' }).catch(() => {})
let pass = 0, fail = 0

async function req(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* 非 JSON */ }
  return { status: res.status, json, text }
}

function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) }
  else { fail++; console.log(`✗ ${name} ${detail}`) }
}

// 1. 健康检查
let r = await req('GET', '/api/health')
check('健康接口返回已连接', r.status === 200 && r.json.ok === true, JSON.stringify(r.json))

// 2. 总览
r = await req('GET', '/api/overview')
check('总览统计正确(2 容器/1 运行/2 镜像)',
  r.status === 200 && r.json.containers === 2 && r.json.running === 1 && r.json.images === 2, JSON.stringify(r.json))

// 3. 容器列表 / 详情 / 日志
r = await req('GET', '/api/containers')
check('容器列表 2 条', r.status === 200 && r.json.length === 2, JSON.stringify(r.json))
r = await req('GET', '/api/containers/c001')
check('容器详情含名称', r.status === 200 && r.json.Name === 'heart-rate-relay', JSON.stringify(r.json))
r = await req('GET', '/api/containers/c001/logs')
check('容器日志可读', r.status === 200 && r.json.logs.includes('8765'), JSON.stringify(r.json))

// 4. 容器六个动作逐个验证状态变化
const states = []
for (const a of ['stop', 'start', 'restart', 'pause', 'unpause', 'kill']) {
  r = await req('POST', `/api/containers/c001/${a}`)
  check(`容器操作 ${a}`, r.status === 200 && r.json.message === '操作成功', `${r.status} ${r.text}`)
  if (a === 'pause' || a === 'kill') {
    const l = await req('GET', '/api/containers?all=true')
    states.push(l.json.find(c => c.Id === 'c001').State)
  }
}
check('暂停后状态为 paused', states[0] === 'paused', String(states))
check('强制结束后状态为 exited', states[1] === 'exited', String(states))

// 5. 容器删除(运行中非强制 409 / 强制 200)
await req('POST', '/api/containers/c001/start')
r = await req('DELETE', '/api/containers/c001')
check('非强制删除运行中容器返回 409', r.status === 409, `${r.status}`)
r = await req('DELETE', '/api/containers/c001?force=true')
check('强制删除容器成功', r.status === 200, `${r.status} ${r.text}`)
r = await req('GET', '/api/containers?all=true')
check('删除后仅剩 1 个容器', r.json.length === 1, JSON.stringify(r.json))

// 6. 镜像列表 / 详情 / 打标签 / 删除
r = await req('GET', '/api/images')
check('镜像列表 2 条', r.status === 200 && r.json.length === 2, JSON.stringify(r.json))
r = await req('GET', '/api/images/sha256:img001')
check('镜像详情可读', r.status === 200 && r.json.Id === 'sha256:img001', JSON.stringify(r.json))
r = await req('POST', '/api/images/sha256:img001/tag', { repo: 'e2e/heart', tag: 'v1' })
check('镜像打标签成功', r.status === 200, `${r.status} ${r.text}`)
r = await req('GET', '/api/images')
check('新标签出现在列表', JSON.stringify(r.json).includes('e2e/heart:v1'), JSON.stringify(r.json))

// 7. 拉取测试镜像(使用 heart-rate-share 仓库的镜像引用)+ 流式进度
r = await req('POST', '/api/images/pull', { image: 'mawjgit/heart-rate-share:latest' })
check('拉取镜像请求成功(NDJSON 流)', r.status === 200, `${r.status}`)
const lines = r.text.trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
check('拉取流包含进度行与完成行', lines.length >= 5 && lines.some(l => l.status === '拉取完成'), JSON.stringify(lines))
r = await req('GET', '/api/images')
check('拉取后镜像数变为 3', r.json.length === 3, JSON.stringify(r.json))

// 8. 镜像删除
r = await req('DELETE', '/api/images/sha256:img002')
check('删除镜像成功', r.status === 200, `${r.status} ${r.text}`)

// 9. 卷
r = await req('GET', '/api/volumes')
check('卷列表 1 条', r.status === 200 && r.json.length === 1, JSON.stringify(r.json))
r = await req('DELETE', '/api/volumes/app-data')
check('删除卷成功', r.status === 200, `${r.status} ${r.text}`)
r = await req('GET', '/api/volumes')
check('删除后卷为空', r.json.length === 0, JSON.stringify(r.json))

// 10. 网络
r = await req('GET', '/api/networks')
check('网络列表 1 条', r.status === 200 && r.json.length === 1, JSON.stringify(r.json))
r = await req('DELETE', '/api/networks/net001')
check('删除网络成功', r.status === 200, `${r.status} ${r.text}`)

// 11. 编排项目:扫描项目根目录(每个子文件夹一份 compose)
const compose = 'services:\n  relay:\n    image: mawjgit/heart-rate-share:latest\n    ports:\n      - "8765:8765"\n  worker:\n    image: alpine:3.19\n'
r = await req('GET', '/api/projects')
const 初始数 = Array.isArray(r.json) ? r.json.length : 0
check('项目列表来自目录扫描', r.status === 200 && Array.isArray(r.json), `${r.status} ${r.text}`)
r = await req('POST', '/api/projects', { name: 'heart', compose })
check('创建编排项目(写目录)', r.status === 201 && r.json.name === 'heart', `${r.status} ${r.text}`)
check('服务数解析正确', r.json.services === 2, JSON.stringify(r.json))
r = await req('POST', '/api/projects', { name: 'heart', compose })
check('重复项目返回 409', r.status === 409, `${r.status}`)
r = await req('POST', '/api/projects', { name: '../evil', compose })
check('非法名称返回 400', r.status === 400, `${r.status}`)
r = await req('GET', '/api/projects/heart/compose')
check('读取 compose 原文', r.status === 200 && r.json.compose.includes('relay'), `${r.status}`)
r = await req('PUT', '/api/projects/heart/compose', { compose: compose + '# 更新\n' })
check('保存 compose', r.status === 200, `${r.status} ${r.text}`)
r = await req('GET', '/api/projects')
check('项目数 +1', r.json.length === 初始数 + 1, JSON.stringify(r.json))
check('新项目状态为未部署', r.json.find(p => p.name === 'heart')?.status === '未部署', JSON.stringify(r.json))
r = await req('DELETE', '/api/projects/heart')
check('删除项目', r.status === 200, `${r.status} ${r.text}`)

// 12. 设置(无效地址不能污染当前配置)
r = await req('GET', '/api/settings')
check('读取设置返回当前引擎', r.status === 200 && r.json.engine === 'tcp://127.0.0.1:2375', JSON.stringify(r.json))
r = await req('PUT', '/api/settings', { engine: 'ftp://x' })
check('非法协议返回 400', r.status === 400, `${r.status}`)
r = await req('PUT', '/api/settings', { engine: 'tcp://127.0.0.1:1' })
check('不可达引擎返回 502', r.status === 502, `${r.status}`)
r = await req('GET', '/api/settings')
check('设置未被失败请求改动', r.json.engine === 'tcp://127.0.0.1:2375', JSON.stringify(r.json))

// 13. 错误与静态资源
r = await req('GET', '/api/containers/nope')
check('不存在的容器 404', r.status === 404, `${r.status}`)
r = await req('GET', '/api/nothing')
check('未知接口 404', r.status === 404, `${r.status}`)
r = await req('POST', '/api/images/pull', { image: '' })
check('空镜像名 400', r.status === 400, `${r.status}`)
const idx = await fetch(base + '/')
check('首页可访问', idx.status === 200 && (await idx.text()).includes('<div id="root"'), `${idx.status}`)
const js = await fetch(base + '/assets/' + (await (await fetch(base + '/')).text()).match(/assets\/[^"']+\.js/)[0].replace('assets/', ''))
check('前端 JS 资源可访问', js.status === 200, `${js.status}`)

console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)
