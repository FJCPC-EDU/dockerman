const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/镜像.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('构建缓存视图')) { console.log('已打过补丁'); process.exit(0) }

// 状态
c = c.replace(
  `  const [删标签目标, 设删标签目标] = useState<行 | null>(null)`,
  `  const [删标签目标, 设删标签目标] = useState<行 | null>(null)
  const [视图, 设视图] = useState<'镜像列表' | '构建缓存'>('镜像列表')
  const [缓存, 设缓存] = useState<{ ID: string; Type: string; Description: string; Size: number; InUse: boolean; Shared: boolean; UsageCount: number; CreatedAt: string; LastUsedAt: string }[]>([])
  const [缓存统计, 设缓存统计] = useState({ totalSize: 0, count: 0, activeCount: 0 })
  const [缓存载入, 设缓存载入] = useState(false)`
)
// 函数:加载缓存/清理
c = c.replace(
  `  async function 删标签(tag: string) {`,
  `  async function 加载缓存() {
    设缓存载入(true)
    try {
      const r = await api.构建缓存()
      设缓存(r.items || [])
      设缓存统计({ totalSize: r.totalSize, count: r.count, activeCount: r.activeCount })
    } catch { 设缓存([]) }
    finally { 设缓存载入(false) }
  }

  async function 清理缓存(all: boolean) {
    if (!window.confirm(all ? '清理全部构建缓存(含仍在使用的)?' : '清理未使用的构建缓存?')) return
    await 执行('prune', async () => {
      const r = await api.清理构建缓存(all)
      设消息(r.message + (r.spaceReclaimed ? ',释放 ' + 格式化(r.spaceReclaimed) : ''))
      await 加载缓存()
    })
  }

  useEffect(() => { if (视图 === '构建缓存') void 加载缓存() }, [视图])

  async function 删标签(tag: string) {`
)
// 分组:给"镜像列表/构建缓存"加变更回调
c = c.replace(
  `        { 项: [{ 标签: '镜像列表' }, { 标签: '构建缓存' }], 当前: '镜像列表' },`,
  `        { 项: [{ 标签: '镜像列表' }, { 标签: '构建缓存' }], 当前: 视图,
          变更: (v: string) => 设视图(v === '构建缓存' ? '构建缓存' : '镜像列表') },`
)
// 条件渲染:资源页外包一层。找到 <资源页 选中=... 配置={{ 前插入条件
const 锚 = `    <资源页 选中={选中} on选中={设选中} 配置={{`
const 缓存面板 = `    {视图 === '构建缓存' ? <div className="page">
      <统计行 列数={4} 项={[
        { 图标名: '文件', 值: 缓存统计.count, 标签: '缓存条目', 提示: '构建缓存', 色调: 'blue' },
        { 图标名: '活动', 值: 缓存统计.activeCount, 标签: '使用中', 提示: '被镜像引用', 色调: 'green' },
        { 图标名: '删除', 值: 格式化(缓存统计.totalSize), 标签: '占用空间', 提示: '可回收', 色调: 'orange' },
        { 图标名: '刷新', 值: 缓存.length, 标签: '当前显示', 提示: '实时读取', 色调: 'gray' },
      ]} />
      <div className="toolbar"><div className="toolbar-row">
        <span className="chip chip-gray">Docker 构建缓存明细</span>
        <div className="spacer" />
        <button className="icon-btn" title="刷新" onClick={() => void 加载缓存()}><图标 名="刷新" 尺寸={15} /></button>
        <button className="btn btn-warn" onClick={() => void 清理缓存(false)}>清理未使用</button>
        <button className="btn btn-danger" onClick={() => void 清理缓存(true)}>清理全部</button>
      </div></div>
      <div className="table-card"><table className="data">
        <thead><tr><th style={{width:'120px'}}>ID</th><th style={{width:'110px'}}>类型</th><th>描述</th>
          <th style={{width:'100px'}}>大小</th><th style={{width:'100px'}}>状态</th>
          <th style={{width:'80px'}}>使用次数</th><th style={{width:'150px'}}>创建时间</th><th style={{width:'150px'}}>最后使用</th></tr></thead>
        <tbody>
          {缓存载入 && <tr><td colSpan={8} style={{textAlign:'center',padding:40,color:'var(--ink-4)'}}>加载中…</td></tr>}
          {!缓存载入 && 缓存.length === 0 && <tr><td colSpan={8} style={{textAlign:'center',padding:50}}>
            <图标 名="文件" 尺寸={26} /><div style={{marginTop:8,color:'var(--ink-2)'}}>暂无构建缓存</div>
          </td></tr>}
          {缓存.map(e => <tr key={e.ID}>
            <td className="mono-nowrap" title={e.ID}>{e.ID.slice(0,12)}</td>
            <td><span className="chip chip-gray">{e.Type || '-'}</span></td>
            <td title={e.Description}>{e.Description || '-'}</td>
            <td>{e.Size >= 0 ? 格式化(e.Size) : '未知'}</td>
            <td><span className={\`chip \${e.InUse ? 'chip-green' : 'chip-orange'}\`}>
              {(e.InUse ? '使用中' : '空闲') + (e.Shared ? '(共享)' : '')}</span></td>
            <td>{e.UsageCount}</td>
            <td>{e.CreatedAt ? new Date(e.CreatedAt).toLocaleString('zh-CN',{hour12:false}) : '-'}</td>
            <td>{e.LastUsedAt ? new Date(e.LastUsedAt).toLocaleString('zh-CN',{hour12:false}) : '-'}</td>
          </tr>)}
        </tbody>
      </table></div>
    </div> :
    <资源页 选中={选中} on选中={设选中} 配置={{`
c = c.replace(锚, 缓存面板)
// 闭合:找到资源页结束的 />} 后加 }
// 资源页配置结束通常是 `    }} />` 或 `     }} />`
const 尾 = `    }} />`
const idx = c.lastIndexOf(尾)
if (idx < 0) { console.log('未找到资源页结尾'); process.exit(1) }
c = c.slice(0, idx + 尾.length) + `\n    }` + c.slice(idx + 尾.length)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')