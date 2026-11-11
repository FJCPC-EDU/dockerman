const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/空间清理.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('磁盘明细')) { console.log('已打过补丁'); process.exit(0) }

// 状态
c = c.replace(
  `  const [载入中, 设载入中] = useState(true)`,
  `  const [载入中, 设载入中] = useState(true)
  const [磁盘明细, 设磁盘明细] = useState<{
    imagesSize: number; containersSize: number; volumesSize: number; buildCacheSize: number
    imagesCount: number; containersCount: number; volumesCount: number; buildCacheCount: number
    reclaimable: number; note: string
  } | null>(null)`
)
// 刷新里拉明细
c = c.replace(
  `  const 刷新 = () => {
    设载入中(true)
    api.清理候选()`,
  `  const 刷新 = () => {
    设载入中(true)
    api.系统磁盘占用().then(设磁盘明细).catch(() => {})
    api.清理候选()`
)
// 渲染:在统计行后插明细卡片
const 锚 = `    <div className="toolbar">`
const 卡片 = `    {磁盘明细 && <section className="card" style={{ marginBottom: 10 }}>
      <div className="logs-head"><图标 名="磁盘" 尺寸={13} />Docker 存储占用明细
        <span className="chip chip-gray" style={{ marginLeft: 'auto' }}>来自 /system/df</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, padding: 12 }}>
        {[
          { 名: '镜像', 值: 磁盘明细.imagesSize, 数: 磁盘明细.imagesCount, 图标: '镜像' },
          { 名: '容器可写层', 值: 磁盘明细.containersSize, 数: 磁盘明细.containersCount, 图标: '容器' },
          { 名: '数据卷', 值: 磁盘明细.volumesSize, 数: 磁盘明细.volumesCount, 图标: '数据卷' },
          { 名: '构建缓存', 值: 磁盘明细.buildCacheSize, 数: 磁盘明细.buildCacheCount, 图标: '立方体' },
        ].map(x => <div key={x.名} style={{ padding: 10, borderRadius: 8, background: 'var(--bg-soft)' }}>
          <div className="setting-hint" style={{ marginBottom: 4 }}>{x.名} · {x.数} 项</div>
          <div style={{ fontWeight: 700, fontSize: '.95rem' }}>{格式化(x.值)}</div>
        </div>)}
      </div>
      <div className="setting-hint" style={{ padding: '0 12px 12px' }}>
        可安全回收(构建缓存):{格式化(磁盘明细.reclaimable)} · {磁盘明细.note}
      </div>
    </section>}
` + 锚
if (!c.includes(锚)) { console.log('未找到 toolbar 锚点'); process.exit(1) }
c = c.replace(锚, 卡片)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')