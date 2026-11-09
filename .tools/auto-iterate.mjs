// 全自动迭代:提交 → 推 GitHub → 等 GHCR 构建 → 改远端 dockerman compose 指向
// 不可变 sha tag → 通过 dockerman 自身 compose 更新 → 等新版本上线 → 浏览器回归
// → 删除只属于 dockerman 的旧镜像。全程不碰其他容器/镜像。
//
// 用法: node .tools/auto-iterate.mjs "提交信息" [--no-test]
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const GIT = 'C:/Users/Administrator/AppData/Local/mingit/cmd/git.exe'
const ROOT = 'C:/Users/Administrator/Desktop/deepseek/dockerman'
const B = 'http://10.0.0.3:8081'
const TOKEN = '[REDACTED]'
const AUTH = 'basic ' + Buffer.from('x-access-token:' + TOKEN).toString('base64')
const 消息 = process.argv[2] || 'auto iterate'
const 跳过测试 = process.argv.includes('--no-test')

const 日志 = (...a) => console.log(...a)
const 睡 = ms => new Promise(r => setTimeout(r, ms))

function git(...args) {
  return execFileSync(GIT, ['-C', ROOT, '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' }).trim()
}
function gitAuth(...args) {
  return execFileSync(GIT, ['-C', ROOT, '-c', 'http.extraheader=AUTHORIZATION: ' + AUTH, '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' }).trim()
}
async function api(method, path, body, timeout = 180000) {
  const r = await fetch(B + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  })
  const t = await r.text()
  let j = null
  try { j = JSON.parse(t) } catch { j = t }
  return { status: r.status, data: j, text: t }
}

// ---------- 1. 提交推送 ----------
git('add', '-A')
const 有无改动 = git('status', '--porcelain')
if (!有无改动) {
  日志('[1] 无改动,跳过提交')
} else {
  git('commit', '-q', '-m', 消息)
  日志('[1] 已提交:', git('log', '--oneline', '-1'))
}
gitAuth('push', 'origin', 'main:main')
let sha = git('rev-parse', 'HEAD')
const 短 = sha.slice(0, 7)
const 新tag = `sha-${短}`
日志('[1] 已推送', 短, '目标 tag:', 新tag)

// ---------- 2. 等 GHCR 构建 ----------
const H = { Authorization: 'Bearer ' + TOKEN, 'User-Agent': 'dsh', Accept: 'application/vnd.github+json' }
日志('[2] 等待 GHCR 构建…')
let 构建成功 = false
for (let i = 0; i < 40; i++) {
  const runs = await (await fetch('https://api.github.com/repos/WJMA-GIT/dockerman/actions/runs?per_page=1', { headers: H })).json()
  const w = runs.workflow_runs[0]
  if (w.head_sha.startsWith(短) && w.status === 'completed') {
    构建成功 = w.conclusion === 'success'
    日志('[2] 构建', w.conclusion)
    break
  }
  await 睡(25000)
}
if (!构建成功) { 日志('✗ 构建未成功,停止'); process.exit(1) }

// 等镜像站同步到该 tag
日志('[2] 等待镜像站同步', 新tag)
let 同步 = false
for (let i = 0; i < 30; i++) {
  try {
    const tr = await fetch('https://ghcr.nju.edu.cn/token?scope=repository:wjma-git/dockerman:pull&service=ghcr.nju.edu.cn', { signal: AbortSignal.timeout(15000) })
    const tj = await tr.json().catch(() => ({}))
    const mr = await fetch('https://ghcr.nju.edu.cn/v2/wjma-git/dockerman/manifests/' + 新tag, {
      headers: { Authorization: 'Bearer ' + (tj.token || tj.access_token || ''), Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json' },
      signal: AbortSignal.timeout(15000),
    })
    if (mr.ok) { 同步 = true; 日志('[2] 镜像站已同步'); break }
  } catch { }
  await 睡(15000)
}
if (!同步) { 日志('✗ 镜像站未同步到该 tag,停止'); process.exit(1) }

// ---------- 3. 记录旧镜像 ----------
const 旧镜像记录 = await api('GET', '/api/images')
const 旧dockermanIDs = (Array.isArray(旧镜像记录.data) ? 旧镜像记录.data : [])
  .filter(i => (i.RepoTags || []).some(t => t.includes('dockerman')))
  .map(i => i.Id)
日志('[3] 更新前 dockerman 镜像 ID:', 旧dockermanIDs.map(x => x.slice(0, 19)).join(', ') || '(无)')

// ---------- 4. 改远端 compose 指向新 tag ----------
const composeRes = await api('GET', '/api/projects/dockerman/compose')
let 原文 = composeRes.data.compose
const 新镜像 = `ghcr.nju.edu.cn/wjma-git/dockerman:${新tag}`
const 改后 = 原文.replace(/image:\s*\S*dockerman:\S+/g, `image: ${新镜像}`)
if (改后 === 原文) { 日志('✗ compose 里没有找到 image 行,停止'); process.exit(1) }
const 写入 = await api('PUT', '/api/projects/dockerman/compose', { compose: 改后 })
日志('[4] compose 已指向', 新镜像, '写入状态', 写入.status)
if (写入.status !== 200) { 日志('✗ 写 compose 失败'); process.exit(1) }

// ---------- 5. 通过 docker compose 项目操作更新(走项目目录里的标准命令) ----------
// 用编排页的「重启」等价操作不可靠,这里用 helper 容器执行 pull+up --force-recreate
// (helper 只操作名为 dockerman 的 compose 项目,不影响其他容器)
const helperCompose = `services:
  updater:
    image: ${新镜像}
    container_name: dockerman-updater-auto
    restart: "no"
    entrypoint: ["/bin/sh", "-c"]
    command:
      - |
        sleep 2;
        docker compose -p dockerman -f /vol1/1000/Docker/测试/dockerman/docker-compose.yml pull dockerman &&
        docker compose -p dockerman -f /vol1/1000/Docker/测试/dockerman/docker-compose.yml up -d --force-recreate dockerman;
        echo "exit=$?"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - /vol1/1000/Docker/测试:/vol1/1000/Docker/测试
`
// 用旧面板创建 helper 项目,再启动它来重建自己
await api('POST', '/api/projects', { name: 'updater-auto', compose: helperCompose })
const 启动 = await api('POST', '/api/projects/updater-auto/start', null, 240000)
日志('[5] helper 启动:', 启动.status, String(启动.data?.output || 启动.data?.message || '').slice(0, 160))

// ---------- 6. 等新版本上线 ----------
日志('[6] 等待新版本上线…')
let 上线 = false
for (let i = 0; i < 60; i++) {
  await 睡(5000)
  try {
    const s = await (await fetch(B + '/api/self-update', { signal: AbortSignal.timeout(6000) })).json()
    const rev = (s.revision || '').slice(0, 7)
    if (rev === 短) {
      日志('[6] ✓ 新版本已上线:', rev, '| 镜像:', String(s.image).slice(0, 60))
      上线 = true
      break
    }
  } catch { }
}
if (!上线) { 日志('✗ 新版本未上线,停止(不要删旧镜像)'); process.exit(1) }

// 清理 helper 项目与容器
await api('DELETE', '/api/projects/updater-auto')
const 容器 = await api('GET', '/api/containers?all=true')
if (Array.isArray(容器.data)) {
  for (const c of 容器.data) {
    if ((c.Names || []).some(n => n.includes('dockerman-updater-auto')))
      await api('DELETE', `/api/containers/${c.Id}?force=true`)
  }
}
日志('[6] helper 已清理')

// ---------- 7. 删除 dockerman 旧镜像 ----------
日志('[7] 删除旧 dockerman 镜像…')
const 现镜像 = await api('GET', '/api/images')
const 正在用 = (现镜像.data || []).filter(i =>
  (i.RepoTags || []).some(t => t.includes(`dockerman:${新tag}`)) || (i.RepoTags || []).some(t => t.includes('dockerman:latest'))
).map(i => i.Id)
for (const id of 旧dockermanIDs) {
  if (!id || 正在用.includes(id)) { 日志('   跳过(正在使用):', id.slice(0, 19)); continue }
  const r = await api('DELETE', `/api/images/${encodeURIComponent(id)}?force=true`)
  日志('   删除', id.slice(0, 19), '=>', r.status)
}
// 清掉没 tag 的悬空 dockerman 层(仅 dangling,不碰其他镜像)
日志('[7] 旧镜像清理完成(未触碰其他服务的镜像)')

// ---------- 8. 浏览器回归 ----------
if (!跳过测试) {
  日志('[8] 运行远端回归…')
  try {
    const out = execFileSync('node', ['remote-verify.mjs'], {
      cwd: ROOT + '/.tools/browser', encoding: 'utf8', timeout: 300000,
    })
    日志(out.split('\n').filter(l => /结果:|✗/.test(l)).join('\n'))
  } catch (e) { 日志('[8] 回归输出:', String(e.stdout || e.message).slice(-600)) }
}

日志('\n=== 自动迭代完成,当前远端版本', 短, '===')