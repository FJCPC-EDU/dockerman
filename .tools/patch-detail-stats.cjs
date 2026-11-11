const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/容器.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes("r.资源.split(' · ')")) { console.log('已打过补丁'); process.exit(0) }

// 1. 加 uptime 格式化函数
const 锚函数 = `export function 容器页() {`
const 函数 = `// 由容器 Created 时间戳算已运行时长(替代写死的「运行中」)。
function 运行时长(created: number): string {
  if (!created) return '-'
  const 秒 = Math.max(0, Math.floor(Date.now() / 1000 - created))
  if (秒 < 60) return 秒 + ' 秒'
  if (秒 < 3600) return Math.floor(秒 / 60) + ' 分钟'
  if (秒 < 86400) return Math.floor(秒 / 3600) + ' 小时'
  return Math.floor(秒 / 86400) + ' 天'
}

` + 锚函数
if (!c.includes(锚函数)) { console.log('未找到组件入口'); process.exit(1) }
c = c.replace(锚函数, 函数)

// 2. CPU/MEM 用真实采样值
const 旧1 = "{ 键: 'CPU', 值: '-' }, { 键: 'MEM', 值: '-' }"
const 新1 = "{ 键: 'CPU', 值: r.资源 === '-' ? '-' : (r.资源.split(' · ')[0] || '-') }, { 键: 'MEM', 值: r.资源 === '-' ? '-' : (r.资源.split(' · ')[1] || '-') }"
if (!c.includes(旧1)) { console.log('未找到 CPU/MEM'); process.exit(1) }
c = c.replace(旧1, 新1)

// 3. 已运行时间用真实 Created
const 旧2 = "{ 标签: '已运行时间', 值: r.状态 === '运行中' ? '运行中' : '-' }"
const 新2 = "{ 标签: '已运行时间', 值: r.状态 === '运行中' ? 运行时长(行对象?.Created ?? 0) : '-' }"
if (!c.includes(旧2)) { console.log('未找到已运行时间'); process.exit(1) }
c = c.replace(旧2, 新2)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')