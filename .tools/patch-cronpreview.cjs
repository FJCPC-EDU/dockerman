const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/定时任务.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('预览结果')) { console.log('已打过补丁'); process.exit(0) }

// 状态
c = c.replace(
  `  const [历史, 设历史] = useState<执行记录[]>([])`,
  `  const [历史, 设历史] = useState<执行记录[]>([])
  const [预览, 设预览] = useState<{ valid: boolean; next: string[]; describe: string; message: string } | null>(null)
  const [预览中, 设预览中] = useState(false)`
)
// useEffect:草稿 schedule 变化时 debounce 调后端预览
c = c.replace(
  `  useEffect(() => { 刷新() }, [])`,
  `  useEffect(() => { 刷新() }, [])
  useEffect(() => {
    if (!草稿 || !草稿.schedule.trim()) { 设预览(null); return }
    const t = setTimeout(async () => {
      设预览中(true)
      try { 设预览(await api.Cron预览(草稿.schedule)) }
      catch { 设预览(null) }
      finally { 设预览中(false) }
    }, 400)
    return () => clearTimeout(t)
  }, [草稿?.schedule, 草稿 !== null])`
)
// 渲染:替换描述草稿那块
const 旧 = `            {草稿.schedule.trim() && <span className={描述草稿.startsWith('表达式无效') ? 'chip chip-red' : 'chip chip-green'}
              style={{ alignSelf: 'flex-start', marginTop: 4 }}>{描述草稿}</span>}`
const 新 = `            {草稿.schedule.trim() && <div style={{ marginTop: 4, alignSelf: 'stretch' }}>
              <span className={预览 && !预览.valid ? 'chip chip-red' : 'chip chip-green'}>
                {预览中 ? '校验中…' : (预览 ? (预览.valid ? 预览.describe : '表达式无效') : 描述草稿)}
              </span>
              {预览?.valid && 预览.next.length > 0 && <div style={{ marginTop: 6, fontSize: '.7rem', color: 'var(--ink-2)' }}>
                <div style={{ fontWeight: 600, marginBottom: 3 }}>{预览.message}</div>
                {预览.next.map((t, i) => <div key={i} style={{ fontFamily: 'var(--font-mono)' }}>
                  {new Date(t).toLocaleString('zh-CN', { hour12: false })}</div>)}
              </div>}
              {预览 && !预览.valid && <div style={{ marginTop: 4, fontSize: '.7rem', color: 'var(--red-500)' }}>{预览.message}</div>}
            </div>}`
if (!c.includes(旧)) { console.log('未找到描述块'); process.exit(1) }
c = c.replace(旧, 新)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')