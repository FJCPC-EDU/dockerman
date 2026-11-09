const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/卷与网络.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('卷使用情况')) { console.log('已打过补丁'); process.exit(0) }

c = c.replace(
  `  const [提交中, 设提交中] = useState(false)
  const { 错误, 消息, 执行, 设消息 } = 用操作()

  const 刷新 = () => api.卷列表().then(设实时).catch(e => 执行('load', () => Promise.reject(e)))`,
  `  const [提交中, 设提交中] = useState(false)
  const [卷使用情况, 设卷使用情况] = useState<Record<string, { name: string; state: string; target: string }[]>>({})
  const { 错误, 消息, 执行, 设消息 } = 用操作()

  const 刷新 = () => Promise.all([api.卷列表(), api.卷使用情况()])
    .then(([v, u]) => { 设实时(v); 设卷使用情况(u) })
    .catch(e => 执行('load', () => Promise.reject(e)))`
)
// 行:真实容器数与使用状态
c = c.replace(
  `  const 行 = (实时 ?? []).map(v => ({ 名: v.Name, 驱动: v.Driver, 挂载点: v.Mountpoint, 容器数: 0, 时间: '-' }))`,
  `  const 行 = (实时 ?? []).map(v => {
    const 关联 = 卷使用情况[v.Name] || []
    return { 名: v.Name, 驱动: v.Driver, 挂载点: v.Mountpoint, 容器数: 关联.length,
      使用中: 关联.length > 0, 关联, 时间: '-' }
  })
  const 使用数 = 行.filter(r => r.使用中).length
  const 本地驱动数 = 行.filter(r => r.驱动 === 'local').length`
)
// 统计卡
c = c.replace(
  `        { 图标名: '容器', 值: 0, 标签: '使用中', 提示: '被容器挂载', 色调: 'green' },
        { 图标名: '删除', 值: 行.length, 标签: '未使用', 提示: '可清理候选', 色调: 'gray' },
        { 图标名: '数据卷', 值: 0, 标签: 'local 驱动', 提示: '本机存储', 色调: 'blue' },`,
  `        { 图标名: '容器', 值: 使用数, 标签: '使用中', 提示: '被容器挂载', 色调: 'green' },
        { 图标名: '删除', 值: 行.length - 使用数, 标签: '未使用', 提示: '可清理候选', 色调: 'gray' },
        { 图标名: '数据卷', 值: 本地驱动数, 标签: 'local 驱动', 提示: '本机存储', 色调: 'blue' },`
)
// 删除时禁止删除使用中的卷
c = c.replace(
  `  function 删除(r: { 名: string }) {
    if (!window.confirm(`,
  `  function 删除(r: { 名: string; 使用中?: boolean }) {
    if (r.使用中) { void 执行('del', () => Promise.reject(new Error('卷正被容器挂载,请先停止并移除相关容器'))); return }
    if (!window.confirm(`
)
// 详情:把写死的空关联换成真实挂载容器
c = c.replace(
  `关联={{ 标题: '使用关系', 计数: r?.容器数 ?? 0, 项: [] }}`,
  `关联={{ 标题: '使用关系', 计数: r.容器数, 项: r.关联.map(x => ({ 名称: x.name, 说明: x.state + ' · ' + (x.target || '') })) }}`
)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')