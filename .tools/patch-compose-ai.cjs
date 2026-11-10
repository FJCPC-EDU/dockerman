const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/编排.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('AI生成打开')) { console.log('已打过补丁'); process.exit(0) }

c = c.replace(`import { 图标 } from '../icons'`, `import { 图标 } from '../icons'
import { 编排AI生成弹窗 } from '../编排AI生成'`)
c = c.replace(`  const [预检中, 设预检中] = useState(false)`,
  `  const [预检中, 设预检中] = useState(false)
  const [AI生成打开, 设AI生成打开] = useState(false)`)

// 编辑态按钮组:在 取消 按钮后加「AI 生成/模板」
c = c.replace(`                <button className="btn" onClick={() => 设编辑中(false)}>取消</button>`,
  `                <button className="btn" onClick={() => 设编辑中(false)}>取消</button>
                <button className="btn" onClick={() => 设AI生成打开(true)}>
                  <图标 名="火箭" 尺寸={13} />AI 生成 / 模板
                </button>`)

// 弹窗:插在 return 开头 <> 后
const 锚 = `    {范围弹窗` // 不一定存在,用更稳的:找第一个 modal-mask 之前插
// 直接插到 `  return <>` / `  return (` 之后
const 返回 = c.match(/  return <?>\s*\n/)
if (返回) {
  const idx = 返回.index + 返回[0].length
  const 弹窗 = `    {AI生成打开 && <编排AI生成弹窗 当前compose={草稿} 关闭={() => 设AI生成打开(false)}
      采用={(内容) => { 设草稿(内容); 设预检结果(null) }} />}\n`
  c = c.slice(0, idx) + 弹窗 + c.slice(idx)
} else {
  // 兜底:插在第一个 {范围弹窗/导入弹窗/新建中 等 modal 之前
  const m = c.search(/    \{[^\n]*弹窗[^\n]*&&/)
  if (m < 0) { console.log('未找到插入点'); process.exit(1) }
  const 弹窗 = `    {AI生成打开 && <编排AI生成弹窗 当前compose={草稿} 关闭={() => 设AI生成打开(false)}
      采用={(内容) => { 设草稿(内容); 设预检结果(null) }} />}\n`
  c = c.slice(0, m) + 弹窗 + c.slice(m)
}

fs.writeFileSync(p, c, 'utf8')
console.log('完成')