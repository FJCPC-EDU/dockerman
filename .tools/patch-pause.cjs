const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/容器.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes("标题: '暂停'")) { console.log('已打过补丁'); process.exit(0) }

// 行操作:在「重启」后加暂停/恢复
c = c.replace(
  `          { 图标名: '重放', 色调: 'green', 标题: '重启', 禁用: 忙 === 'restart', 点击: () => { 设选中(i); 动作(r, 'restart', \`容器「\${r.名}」已重启\`) } },`,
  `          { 图标名: '重放', 色调: 'green', 标题: '重启', 禁用: 忙 === 'restart', 点击: () => { 设选中(i); 动作(r, 'restart', \`容器「\${r.名}」已重启\`) } },
          ...(r.状态 === '已暂停'
            ? [{ 图标名: '播放', 色调: 'green' as const, 标题: '恢复', 禁用: 忙 === 'unpause', 点击: () => { 设选中(i); 动作(r, 'unpause', \`容器「\${r.名}」已恢复\`) } }]
            : r.状态 === '运行中'
              ? [{ 图标名: '方形', 色调: 'orange' as const, 标题: '暂停', 禁用: 忙 === 'pause', 点击: () => { 设选中(i); 动作(r, 'pause', \`容器「\${r.名}」已暂停\`) } }]
              : []),`
)
// 详情按钮:加暂停/恢复
c = c.replace(
  `          { 标签: '重启', 图标名: '重放', 样式: 'warn', 点击: () => 动作(r, 'restart', \`容器「\${r.名}」已重启\`) },`,
  `          { 标签: '重启', 图标名: '重放', 样式: 'warn' as const, 点击: () => 动作(r, 'restart', \`容器「\${r.名}」已重启\`) },
          ...(r.状态 === '已暂停'
            ? [{ 标签: '恢复', 图标名: '播放', 样式: 'soft' as const, 点击: () => 动作(r, 'unpause', \`容器「\${r.名}」已恢复\`) }]
            : r.状态 === '运行中'
              ? [{ 标签: '暂停', 图标名: '方形', 样式: 'soft' as const, 点击: () => 动作(r, 'pause', \`容器「\${r.名}」已暂停\`) }]
              : []),`
)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')