const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/镜像.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('删标签目标')) { console.log('已打过补丁'); process.exit(0) }

c = c.replace(
  `  const [导入中, 设导入中] = useState(false)`,
  `  const [导入中, 设导入中] = useState(false)
  const [删标签目标, 设删标签目标] = useState<行 | null>(null)`
)
// 函数
c = c.replace(
  `  async function 运行容器(r: 行) {`,
  `  async function 删标签(tag: string) {
    if (!window.confirm('确定删除标签「' + tag + '」吗?镜像层会保留。')) return
    await 执行('untag', async () => {
      await api.删除镜像标签(tag)
      设删标签目标(null)
      await 刷新()
    }, '标签已删除')
  }

  async function 运行容器(r: 行) {`
)
// 详情按钮:加删除标签
c = c.replace(
  `          { 标签: '标签', 图标名: '标签', 样式: 'blue' as const, 点击: () => { 设仓库(r.名.split('/').pop() || ''); 设标签值(r.标签 || 'latest'); 设标签弹窗(true) } },`,
  `          { 标签: '标签', 图标名: '标签', 样式: 'blue' as const, 点击: () => { 设仓库(r.名.split('/').pop() || ''); 设标签值(r.标签 || 'latest'); 设标签弹窗(true) } },
          ...(r.全部标签.length ? [{ 标签: '删除标签', 图标名: '删除', 样式: 'blue' as const, 点击: () => 设删标签目标(r) }] : []),`
)
// 弹窗:插在 {更新目标 之前
const 锚 = `    {更新目标 && <div className="modal-mask"`
const 弹窗 = `    {删标签目标 && <div className="modal-mask" onClick={() => 设删标签目标(null)}>
      <div className="modal" style={{ width: 'min(460px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="删除镜像标签">
        <div className="modal-head">
          <h3 className="modal-title">删除镜像标签</h3>
          <button className="icon-btn" onClick={() => 设删标签目标(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <div className="setting-hint" style={{ marginBottom: 8 }}>选中一个标签删除,镜像层本身会保留</div>
          {删标签目标.全部标签.map(t => <button key={t} className="palette-item" style={{ width: '100%' }}
            onClick={() => void 删标签(t)}>
            <span className="palette-title">{t}</span>
            <图标 名="删除" 尺寸={13} />
          </button>)}
        </div>
        <div className="modal-foot"><button className="btn" onClick={() => 设删标签目标(null)}>取消</button></div>
      </div>
    </div>}

`
c = c.replace(锚, 弹窗 + 锚)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')