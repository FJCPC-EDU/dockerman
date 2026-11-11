const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/设置.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('function 显(')) { console.log('筛选已存在'); process.exit(0) }

// 1. 加筛选函数(分类 + 关键字),插在 切分类 之后
c = c.replace(
  `  function 切主题() {`,
  `  // 分类与搜索筛选:之前 分类/搜索 只改 state 不生效,这里真正过滤设置卡。
  const 分类关键词: Record<string, string[]> = {
    general: ['常规', '引擎连接', '关于与系统信息', '系统诊断', '外观', '主题', '内网地址'],
    deployment: ['部署', '编排项目', '项目根目录', '部署默认值', '私有镜像仓库', '版本更新', '镜像'],
    services: ['服务', '侧边栏显隐', '登录认证', 'AI 助手', '认证'],
    notifications: ['通知', '渠道', '事件偏好', 'webhook', '企业微信', 'ntfy'],
  }
  function 显(分类键: string, 关键词: string): boolean {
    if (分类 !== 分类键) return false
    const q = 搜索.trim().toLowerCase()
    if (!q) return true
    const 词 = (关键词 + ' ' + (分类关键词[分类键] || []).join(' ')).toLowerCase()
    return 词.includes(q)
  }

  function 切主题() {`
)

// 2. 给每个设置卡加条件渲染(按标题定位,只改开头标签)
const 卡 = [
  ['引擎连接', 'general', '引擎连接 Docker Engine 地址 API 版本 内网地址'],
  ['编排项目', 'deployment', '编排项目 项目根目录 compose 文件名'],
  ['关于与系统信息', 'general', '关于 系统信息 引擎 API 操作系统 存储驱动 CPU 内存 容器 镜像'],
  ['服务配置', 'services', '服务配置 侧边栏显隐 导航页 端口'],
  ['系统诊断', 'general', '系统诊断 引擎连通性 Docker 版本 导出诊断包'],
  ['外观', 'general', '外观 主题配色 切换'],
  ['通知渠道管理', 'notifications', '通知渠道 事件偏好 定时任务失败 镜像可更新 部署完成 webhook'],
  ['登录认证', 'services', '登录认证 用户名 密码 退出登录'],
  ['部署默认值', 'deployment', '部署默认值 PUID PGID 时区 媒体目录 端口范围'],
  ['私有镜像仓库', 'deployment', '私有镜像仓库 地址 用户名 密码'],
  ['AI 助手', 'services', 'AI 助手 模型 连接 API Key 生成 compose'],
  ['版本更新', 'deployment', '版本更新 当前镜像 当前版本 自更新 检查并更新'],
]
let n = 0
for (const [标题, 分类键, 关键词] of 卡) {
  const 旧 = `        <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>${标题}</h2>`
  const 新 = `        {显('${分类键}', '${关键词}') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>${标题}</h2>`
  if (!c.includes(旧)) { console.log('!! 未找到卡片:', 标题); continue }
  c = c.replace(旧, 新)
  n++
}
// 3. 每张卡结尾的 </section> 需要补 },但只补我们改过的那些。
// 用占位法:把已加 {显(...) && <section ... 的段落结尾 </section> 改成 </section>}
const 行 = c.split('\n')
const out = []
let 栈 = 0
for (const l of 行) {
  if (/^\s*\{显\('(general|deployment|services|notifications)',/.test(l)) { 栈++; out.push(l); continue }
  if (栈 > 0 && /^\s*<\/section>\s*$/.test(l)) {
    out.push(l.replace('</section>', '</section>}'))
    栈--
    continue
  }
  out.push(l)
}
c = out.join('\n')
fs.writeFileSync(p, c, 'utf8')
console.log('已加筛选卡片', n, '处')