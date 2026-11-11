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
// GitHub 偶发 schannel TLS 握手失败,重试几次即可;失败时 stdout/stderr 一起看。
async function gitAuthPush() {
  for (let i = 0; i < 5; i++) {
    try {
      return execFileSync(GIT, ['-C', ROOT, '-c', 'http.extraheader=AUTHORIZATION: ' + AUTH, '-c', 'core.autocrlf=false', 'push', 'origin', 'main:main'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    } catch (e) {
      const msg = String(e.stderr || e.message || '')
      if (i === 4) throw e
      if (!/schannel|SSL|TLS|handshake|timed out|Could not resolve|unable to access/i.test(msg)) throw e
      日志('[1] git push 瞬时失败,重试', i + 1)
      await 睡(4000 * (i + 1))
    }
  }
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
await gitAuthPush()
let sha = git('rev-parse', 'HEAD')
const 短 = sha.slice(0, 7)
const 新tag = `sha-${短}`
日志('[1] 已推送', 短, '目标 tag:', 新tag)

// ---------- 2. 等 GHCR 构建 ----------
const H = { Authorization: 'Bearer ' + TOKEN, 'User-Agent': 'dsh', Accept: 'application/vnd.github+json' }
日志('[2] 等待 GHCR 构建…')
let 构建成功 = false
let 已重跑 = false
for (let i = 0; i < 50; i++) {
  const runs = await (await fetch('https://api.github.com/repos/WJMA-GIT/dockerman/actions/runs?per_page=1', { headers: H })).json()
  const w = runs.workflow_runs[0]
  if (w.head_sha.startsWith(短) && w.status === 'completed') {
    if (w.conclusion === 'success') {
      构建成功 = true
      日志('[2] 构建 success')
      break
    }
    // GitHub Actions 偶发瞬时故障(job 没起来),自动重跑一次
    if (!已重跑) {
      已重跑 = true
      const rr = await fetch('https://api.github.com/repos/WJMA-GIT/dockerman/actions/workflows/ghcr.yml/dispatches', {
        method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: 'main' }),
      })
      日志('[2] 构建失败,自动重跑一次:', rr.status)
      await 睡(10000)
      continue
    }
    日志('[2] 构建重跑后仍失败', w.conclusion)
    break
  }
  await 睡(25000)
}
if (!构建成功) { 日志('✗ 构建未成功,停止'); process.exit(1) }

// 等镜像站同步到该 tag。注意:镜像站(ghcr.nju.edu.cn)偶尔整体 502,此时连旧 tag 也取不到,
// 属于基础设施故障,不是"tag 未同步"。这种情况必须显式区分,避免误判;且绝不改远端 compose。
日志('[2] 等待镜像站同步', 新tag)
const MIRROR = 'https://ghcr.nju.edu.cn'
let 同步 = false
let 全挂 = false
for (let i = 0; i < 8; i++) {
  const 探 = async (tag) => {
    try {
      const tr = await fetch(MIRROR + '/token?scope=repository:wjma-git/dockerman:pull&service=ghcr.nju.edu.cn', { signal: AbortSignal.timeout(12000) })
      const tj = await tr.json().catch(() => ({}))
      const mr = await fetch(MIRROR + '/v2/wjma-git/dockerman/manifests/' + tag, {
        headers: { Authorization: 'Bearer ' + (tj.token || tj.access_token || ''), Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json' },
        signal: AbortSignal.timeout(15000),
      })
      return mr.status
    } catch { return 0 }
  }
  const 新状态 = await 探(新tag)
  if (新状态 === 200) { 同步 = true; 日志('[2] 镜像站已同步'); break }
  // 新 tag 未就绪时探一次旧 tag:旧 tag 也失败 => 镜像站整体故障,别再空等
  const 旧状态 = await 探('latest')
  if (旧状态 === 0 || 旧状态 >= 500) {
    全挂 = true
    日志('[2] 镜像站整体故障(latest 也', 旧状态 || '超时', ')')
    break
  }
  await 睡(12000)
}
if (!同步) {
  if (全挂) {
    日志('[2] 镜像站整体故障 → 走官方源 helper 兜底部署(不依赖镜像站)…')
    try {
      const out = execFileSync('node', ['deploy-via-official.mjs', 新tag], {
        cwd: ROOT + '/.tools', encoding: 'utf8', timeout: 900000,
      })
      日志(out.split('\n').filter(l => /\[|✓|✗|完成/.test(l)).join('\n'))
      const s = (await api('GET', '/api/self-update')).data
      if (!(s?.revision || '').startsWith(短)) { 日志('✗ 官方源兜底后版本仍不对,停止'); process.exit(1) }
      日志('[2] ✓ 官方源兜底部署成功:', 短)
      // 兜底部署已含删旧镜像;补一次远端回归
      if (!跳过测试) {
        const rv = execFileSync('node', ['remote-verify.mjs'], { cwd: ROOT + '/.tools/browser', encoding: 'utf8', timeout: 300000 })
        日志(rv.split('\n').filter(l => /结果:|✗/.test(l)).join('\n'))
      }
      日志('\n=== 自动迭代完成(官方源兜底),当前远端版本', 短, '===')
      process.exit(0)
    } catch (e) {
      日志('✗ 官方源兜底失败:', String(e.stdout || e.message).slice(-300))
      process.exit(1)
    }
  }
  日志('✗ 镜像站未同步到该 tag,停止(远端未改动)')
  process.exit(1)
}

// ---------- 3. 记录旧镜像 ----------
const 旧镜像记录 = await api('GET', '/api/images')
const 旧dockermanIDs = (Array.isArray(旧镜像记录.data) ? 旧镜像记录.data : [])
  .filter(i => (i.RepoTags || []).some(t => t.includes('dockerman')))
  .map(i => i.Id)
日志('[3] 更新前 dockerman 镜像 ID:', 旧dockermanIDs.map(x => x.slice(0, 19)).join(', ') || '(无)')

// ---------- 4. 改远端 compose 指向新 tag ----------
// 旧版面板可能读不到 compose(项目根挂载问题),此时改用官方源 helper 兜底部署,
// 避免整条自动链路因一次读取失败而中断。
const composeRes = await api('GET', '/api/projects/dockerman/compose')
let 原文 = composeRes.data?.compose
if (!原文 || composeRes.status !== 200) {
  日志('[4] 面板读取 compose 失败,改用官方源 helper 兜底部署…')
  try {
    const out = execFileSync('node', ['deploy-via-official.mjs', 新tag], {
      cwd: ROOT + '/.tools', encoding: 'utf8', timeout: 900000,
    })
    日志(out.split('\n').filter(l => /\[|✓|✗|完成/.test(l)).join('\n'))
    const s = (await api('GET', '/api/self-update')).data
    if (!(s?.revision || '').startsWith(短)) { 日志('✗ 兜底后版本仍不对,停止'); process.exit(1) }
    if (!跳过测试) {
      const rv = execFileSync('node', ['remote-verify.mjs'], { cwd: ROOT + '/.tools/browser', encoding: 'utf8', timeout: 300000 })
      日志(rv.split('\n').filter(l => /结果:|✗/.test(l)).join('\n'))
    }
    日志('\n=== 自动迭代完成(helper 兜底),当前远端版本', 短, '===')
    process.exit(0)
  } catch (e) {
    日志('✗ helper 兜底失败:', String(e.stdout || e.message).slice(-300))
    process.exit(1)
  }
}
const 新镜像 = `ghcr.nju.edu.cn/wjma-git/dockerman:${新tag}`
const 改后 = 原文.replace(/image:\s*\S*dockerman:\S+/g, `image: ${新镜像}`)
if (改后 === 原文) { 日志('✗ compose 里没有找到 image 行,停止'); process.exit(1) }
const 写入 = await api('PUT', '/api/projects/dockerman/compose', { compose: 改后 })
日志('[4] compose 已指向', 新镜像, '写入状态', 写入.status)
if (写入.status !== 200) { 日志('✗ 写 compose 失败'); process.exit(1) }

// ---------- 5. 通过 dockerman 自身的更新接口重建 ----------
// self-update 内部会派生独立容器执行 compose pull + up --force-recreate,
// 不阻塞 HTTP 请求;compose 已指向新 tag,所以拉的就是新镜像。
const 触发 = await api('POST', '/api/self-update', {}, 60000)
日志('[5] 自更新已触发:', 触发.status, String(触发.text).slice(0, 120))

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
if (!上线) {
  日志('✗ 新版本未上线,回滚 compose 到旧镜像并停止(不删旧镜像)')
  await api('PUT', '/api/projects/dockerman/compose', { compose: 原文 })
  process.exit(1)
}

// 清理历史遗留的 helper 项目(早期版本用过),不影响其他项目
await api('DELETE', '/api/projects/updater-auto')

// ---------- 7. 删除 dockerman 旧镜像 ----------
// 判定"正在使用"的唯一依据:当前容器列表里的 ImageID,而不是 tag。
// 新版本刚上线时旧容器可能还没完全退出,先等一小会儿再读引用,避免误判跳过。
日志('[7] 删除旧 dockerman 镜像…')
await 睡(8000)
const 所有容器 = await api('GET', '/api/containers?all=true')
const 被引用的ID = new Set((Array.isArray(所有容器.data) ? 所有容器.data : []).map(x => x.ImageID))
const 现镜像 = await api('GET', '/api/images')
const 当前列表 = Array.isArray(现镜像.data) ? 现镜像.data : []

// 候选 = 更新前记录的 dockerman 镜像 + 所有带 dockerman tag 的镜像。
// 不碰无 tag 的悬空镜像:那可能是别的服务留下的,删了会违反"只碰 dockerman"的约束。
// 悬空层交给 compose pull 的引用计数自然回收。
const 候选 = new Set(旧dockermanIDs)
for (const i of 当前列表) {
  const tags = i.RepoTags || []
  if (tags.some(t => t.includes('dockerman'))) 候选.add(i.Id)
}
for (const id of 候选) {
  if (!id || 被引用的ID.has(id)) { 日志('   跳过(容器在用):', id.slice(0, 19)); continue }
  const r = await api('DELETE', `/api/images/${encodeURIComponent(id)}?force=true`)
  日志('   删除', id.slice(0, 19), '=>', r.status, r.status !== 200 ? String(r.text).slice(0, 80) : '')
}
日志('[7] 旧镜像清理完成(未触碰其他服务的容器)')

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