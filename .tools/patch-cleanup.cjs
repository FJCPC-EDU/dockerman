const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/空间清理.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('recommendation')) { console.log('已打过补丁'); process.exit(0) }

c = c.replace(
  `type 清理分组 = { group: string; icon: string; risk: string; kind: string; items: 清理项[]; size: number }`,
  `type 清理分组 = {
  group: string; icon: string; risk: string; kind: string; items: 清理项[]; size: number
  recommendation: 'clean' | 'optional' | 'keep'; reason: string; defaultSelected: boolean
}
const 建议中文: Record<string, string> = { clean: '建议清理', optional: '可选清理', keep: '建议保留' }`
)
// 状态:建议筛选
c = c.replace(
  `  const [风险, 设风险] = useState('全部风险')`,
  `  const [风险, 设风险] = useState('全部风险')
  const [建议, 设建议] = useState('全部建议')`
)
// 刷新:默认选中 clean 分组
c = c.replace(
  `        设选中([])
        设评估时间(new Date())`,
  `        const 默认键 = (r.groups ?? [])
          .filter(g => g.defaultSelected)
          .flatMap(g => g.items.map(it => (g.kind + '|' + (it.ident || it.name))))
        设选中(默认键)
        设评估时间(new Date())`
)
// 过滤:加建议
c = c.replace(
  `    .filter(g => 风险 === '全部风险' || g.risk === 风险)`,
  `    .filter(g => 风险 === '全部风险' || g.risk === 风险)
    .filter(g => 建议 === '全部建议' || 建议中文[g.recommendation] === 建议)`
)
// 执行清理:高风险二次确认
c = c.replace(
  `    if (!window.confirm(\`将清理:\${类型.join('、')}。未使用的资源会被永久删除,不可撤销。\`)) return`,
  `    const 有高风险 = 类型.includes('volumes') || 类型.includes('containers')
    const 确认语 = 有高风险
      ? '你选择了数据卷或已停止容器,这类资源可能包含无法恢复的数据。确定继续吗?'
      : \`将清理:\${类型.join('、')}。未使用的资源会被永久删除,不可撤销。\`
    if (!window.confirm(确认语)) return`
)
// 工具栏:加建议筛选
c = c.replace(
  `        <分段 项={[{ 标签: '全部风险' }, { 标签: '低风险' }, { 标签: '中风险' }, { 标签: '高风险' }]} 当前={风险} 变更={设风险} />
        <div className="spacer" />`,
  `        <分段 项={[{ 标签: '全部风险' }, { 标签: '低风险' }, { 标签: '中风险' }, { 标签: '高风险' }]} 当前={风险} 变更={设风险} />
        <分段 项={[{ 标签: '全部建议' }, { 标签: '建议清理' }, { 标签: '可选清理' }, { 标签: '建议保留' }]} 当前={建议} 变更={设建议} />
        <div className="spacer" />`
)
// 分组头:加建议徽标与原因
c = c.replace(
  `            <div className="cleanup-right">
              <span className="risk"><span className={\`dot \${g.risk === '低风险' ? '' : 'orange'}\`} />{g.risk}</span>`,
  `            <div className="cleanup-right" title={g.reason}>
              <span className={\`chip \${g.recommendation === 'clean' ? 'chip-green' : g.recommendation === 'optional' ? 'chip-orange' : 'chip-gray'}\`}>
                {建议中文[g.recommendation] || '可选清理'}
              </span>
              <span className="risk"><span className={\`dot \${g.risk === '低风险' ? '' : 'orange'}\`} />{g.risk}</span>`
)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')