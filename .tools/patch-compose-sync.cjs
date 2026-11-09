const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/编排.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('有Git来源')) { console.log('已打过补丁'); process.exit(0) }

c = c.replace(
  `  const [提交中, 设提交中] = useState(false)`,
  `  const [提交中, 设提交中] = useState(false)
  const [有Git来源, 设有Git来源] = useState(false)`
)
// 选中项目时读 Git 来源
c = c.replace(
  `  useEffect(() => {
    if (!当前) { 设compose(''); return }
    api.读compose(当前.name).then(r => 设compose(r.compose)).catch(e => 设compose('# 读取失败: ' + e.message))
  }, [当前?.name])`,
  `  useEffect(() => {
    if (!当前) { 设compose(''); 设有Git来源(false); return }
    api.读compose(当前.name).then(r => 设compose(r.compose)).catch(e => 设compose('# 读取失败: ' + e.message))
    api.Git来源(当前.name).then(g => 设有Git来源(g.hasSource)).catch(() => 设有Git来源(false))
  }, [当前?.name])`
)
// 函数:同步 Git
c = c.replace(
  `  async function 删除(name: string) {`,
  `  async function 同步Git(name: string) {
    if (!window.confirm('从记录的 Git 仓库拉取最新 compose 并覆盖当前内容?当前内容会先存入配置历史。')) return
    const 成功 = await 执行('sync', async () => {
      const r = await api.同步Git(name)
      设消息(r.message + '(' + r.file + ')')
      await 刷新()
      设compose((await api.读compose(name)).compose)
    })
    return 成功
  }

  async function 删除(name: string) {`
)
// 详情按钮:加 Git 同步(条件显示)
c = c.replace(
  `          { 标签: '配置历史', 图标名: '时钟', 样式: 'blue', 点击: () => void 打开历史(r.name) },`,
  `          { 标签: '配置历史', 图标名: '时钟', 样式: 'blue', 点击: () => void 打开历史(r.name) },
          ...(有Git来源 ? [{ 标签: 'Git 同步', 图标名: '刷新', 样式: 'blue' as const, 点击: () => void 同步Git(r.name) }] : []),`
)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')