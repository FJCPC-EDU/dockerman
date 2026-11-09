const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/容器.tsx'
let c = fs.readFileSync(p, 'utf8')

// 1) 在 on刷新 行后插入多选/批量/右侧按钮
const 锚1 = `      on刷新: 刷新,\n`
if (!c.includes(锚1)) { console.log('锚1 未找到'); process.exit(1) }
if (!c.includes('可多选: true')) {
  c = c.replace(锚1, 锚1 + `      可多选: true,
      批量操作: [
        { 标签: '批量启动', 图标: '播放', 执行: (行s) => void 批量('start', 行s) },
        { 标签: '批量停止', 图标: '停止', 执行: (行s) => void 批量('stop', 行s) },
        { 标签: '批量重启', 图标: '重放', 执行: (行s) => void 批量('restart', 行s) },
        { 标签: '强制停止', 图标: '停止', 危险: true, 执行: (行s) => void 批量('kill', 行s) },
      ],
      右侧: <button className="btn" onClick={() => void 清理已停止()} title="删除所有已停止的容器">
        <图标 名="删除" 尺寸={14} />清理已停止
      </button>,
`)
  console.log('已插入批量操作配置')
}

// 2) 资源列使用真实值
c = c.replace("渲染: () => <span>-</span> },", "渲染: r => <span>{r.资源}</span> },")
console.log('资源列已接真实值')

// 3) 加批量与清理函数(在 删除 函数之前)
const 锚2 = `  function 删除(目标: 行) {`
if (!c.includes('async function 批量(')) {
  c = c.replace(锚2, `  async function 批量(action: 'start' | 'stop' | 'restart' | 'kill', 行s: 行[]) {
    const ids = 行s.map(r => r.id).filter(Boolean)
    if (!ids.length) return
    const 文案 = { start: '启动', stop: '停止', restart: '重启', kill: '强制停止' }[action]
    if (!window.confirm(\`确定\${文案}选中的 \${ids.length} 个容器吗?\`)) return
    await 执行('batch', async () => {
      const r = await api.批量容器操作(ids, action)
      if (r.failed?.length) 设错误(\`部分失败: \${r.failed.join('; ')}\`)
      else 设消息(\`已\${文案} \${r.ok} 个容器\`)
      await 刷新()
    })
  }

  async function 清理已停止() {
    if (!window.confirm('确定删除所有已停止的容器吗?此操作不可撤销。')) return
    await 执行('prune', async () => {
      const r = await api.清理('containers')
      设消息(\`已清理 \${r.deleted} 个容器\` + (r.spaceReclaimed ? \`,释放 \${r.spaceReclaimed} B\` : ''))
      await 刷新()
    })
  }

` + 锚2)
  console.log('已加入批量/清理函数')
}

fs.writeFileSync(p, c, 'utf8')
console.log('完成')