import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 容器 } from '../types'
import { 统计行, 搜索框, 分段, 用操作, 提示条 } from '../ui'
import { 图标 } from '../icons'

// 5 种社区版任务类型,对齐原项目
const 任务类型 = [
  { 值: 'container_start', 标签: '容器启动', 需要目标: true },
  { 值: 'container_stop', 标签: '容器停止', 需要目标: true },
  { 值: 'container_restart', 标签: '容器重启', 需要目标: true },
  { 值: 'image_update_check', 标签: '镜像更新检测', 需要目标: false },
  { 值: 'build_cache_prune', 标签: '清理构建缓存', 需要目标: false },
]
const 类型中文: Record<string, string> = Object.fromEntries(任务类型.map(t => [t.值, t.标签]))

type 任务 = {
  id: number
  name: string
  taskType: string
  kind: string
  target: string
  action: string
  payload: string
  schedule: string
  enabled: boolean
  describe?: string
  taskTypeLabel?: string
  lastRun?: string
  lastStatus?: string
  lastError?: string
  nextRun?: string
}

type 执行记录 = { id: number; taskId: number; status: string; message: string; manual: boolean; startedAt: string; finishedAt: string }

function 时间(s?: string): string {
  if (!s) return '-'
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString('zh-CN', { hour12: false })
}

type 草稿 = {
  id?: number
  name: string
  taskType: string
  target: string
  payload: string
  schedule: string
  enabled: boolean
}
const 空草稿: 草稿 = { name: '', taskType: 'build_cache_prune', target: '', payload: '', schedule: '@daily', enabled: true }

const 预设 = [
  { 标签: '每小时', 值: '@hourly' }, { 标签: '每天 0 点', 值: '@daily' },
  { 标签: '每天 3 点', 值: '0 3 * * *' }, { 标签: '每周', 值: '@weekly' },
  { 标签: '每月', 值: '0 0 1 * *' },
]

function 描述(cron: string): string {
  const 表: Record<string, string> = { '@hourly': '每小时', '@daily': '每天 00:00', '@weekly': '每周日 00:00', '@monthly': '每月 1 日 00:00' }
  const 原文 = cron.trim()
  if (!原文) return ''
  if (表[原文]) return 表[原文]
  const 段 = 原文.split(/\s+/)
  if (段.length !== 5) return '表达式无效(需要 5 段)'
  const [分, 时] = 段
  const 数字 = (s: string) => /^\d+$/.test(s) ? Number(s) : null
  if (分 === '*' && 时 === '*') return '每分钟'
  if (分.startsWith('*/') && 时 === '*') {
    const n = 数字(分.slice(2))
    return n ? `每 ${n} 分钟` : '表达式无效'
  }
  const m = 数字(分), h = 数字(时)
  if (m !== null && h !== null) return `每天 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  if (m !== null && 时 === '*') return `每小时第 ${m} 分`
  return '自定义:' + 原文
}

export function 定时任务页() {
  const [列表, 设列表] = useState<任务[]>([])
  const [容器列表, 设容器列表] = useState<容器[]>([])
  const [搜索, 设搜索] = useState('')
  const [筛选, 设筛选] = useState('全部')
  const [草稿, 设草稿] = useState<草稿 | null>(null)
  const [提交中, 设提交中] = useState(false)
  const [载入中, 设载入中] = useState(true)
  const [勾选, 设勾选] = useState<Set<number>>(new Set())
  const [历史任务, 设历史任务] = useState<任务 | null>(null)
  const [历史, 设历史] = useState<执行记录[]>([])
  const [预览, 设预览] = useState<{ valid: boolean; next: string[]; describe: string; message: string } | null>(null)
  const [预览中, 设预览中] = useState(false)
  const { 错误, 消息, 执行 } = 用操作()

  const 刷新 = () => {
    设载入中(true)
    Promise.all([api.任务列表(), api.容器列表()])
      .then(([t, c]) => { 设列表(t as 任务[]); 设容器列表(c) })
      .catch(e => 执行('load', () => Promise.reject(e)))
      .finally(() => 设载入中(false))
  }
  useEffect(() => { 刷新() }, [])
  useEffect(() => {
    if (!草稿 || !草稿.schedule.trim()) { 设预览(null); return }
    const t = setTimeout(async () => {
      设预览中(true)
      try { 设预览(await api.Cron预览(草稿.schedule)) }
      catch { 设预览(null) }
      finally { 设预览中(false) }
    }, 400)
    return () => clearTimeout(t)
  }, [草稿?.schedule, 草稿 !== null])

  const 显示 = 列表.filter(t =>
    (筛选 === '全部' || (筛选 === '已启用' ? t.enabled : 筛选 === '已停用' ? !t.enabled : t.taskType === 筛选)) &&
    (!搜索 || t.name.includes(搜索) || t.target.includes(搜索) || t.schedule.includes(搜索)))

  const 启用数 = 列表.filter(t => t.enabled).length
  const 容器任务 = 列表.filter(t => t.taskType?.startsWith('container_')).length
  const 失败数 = 列表.filter(t => t.lastStatus === '失败').length
  const 描述草稿 = 草稿 ? 描述(草稿.schedule) : ''
  const 当前类型 = 任务类型.find(t => t.值 === 草稿?.taskType)

  async function 保存() {
    if (!草稿) return
    if (!草稿.name.trim() || (当前类型?.需要目标 && !草稿.target.trim())) return
    设提交中(true)
    const 成功 = await 执行('save', async () => {
      const 载荷: Record<string, unknown> = {
        name: 草稿.name.trim(), taskType: 草稿.taskType, target: 草稿.target.trim(),
        payload: 草稿.payload, schedule: 草稿.schedule, enabled: 草稿.enabled,
      }
      if (草稿.id) await api.更新任务(草稿.id, 载荷)
      else await api.创建任务(载荷)
      await 刷新()
    }, 草稿.id ? '任务已保存' : '任务已创建')
    设提交中(false)
    if (成功) 设草稿(null)
  }

  function 切勾选(id: number) {
    const 新 = new Set(勾选)
    if (新.has(id)) 新.delete(id); else 新.add(id)
    设勾选(新)
  }

  async function 批量(action: 'enable' | 'disable' | 'run' | 'delete') {
    const ids = [...勾选]
    if (!ids.length) return
    const 文案 = { enable: '批量启用', disable: '批量停用', run: '批量执行', delete: '批量删除' }[action]
    if (action === 'delete' && !window.confirm(`确定删除 ${ids.length} 个任务吗?`)) return
    if (action === 'run' && !window.confirm(`确定立即执行 ${ids.length} 个任务吗?`)) return
    await 执行('batch', async () => {
      await api.批量任务(ids, action)
      设勾选(new Set())
      await 刷新()
    }, 文案 + '完成')
  }

  async function 打开历史(t: 任务) {
    设历史任务(t); 设历史([])
    try { 设历史(await api.任务历史(t.id)) } catch (e) { void 执行('hist', () => Promise.reject(e)) }
  }

  return <div className="page">
    <提示条 错误={错误} 消息={消息} />
    <统计行 列数={4} 项={[
      { 图标名: '时钟', 值: 列表.length, 标签: '全部任务', 提示: '已登记的后台调度', 色调: 'blue' },
      { 图标名: '勾选圆', 值: 启用数, 标签: '已启用', 提示: `共 ${列表.length} 个`, 色调: 'green' },
      { 图标名: '容器', 值: 容器任务, 标签: '容器任务', 提示: `${列表.length - 容器任务} 个系统任务`, 色调: 'green' },
      { 图标名: '警告圆', 值: 失败数, 标签: '最近失败', 提示: 失败数 ? '检查目标是否还在' : '最近运行正常', 色调: 失败数 ? 'red' : 'gray' },
    ]} />

    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索任务名称、类型、调度或目标..." 值={搜索} 变更={设搜索} />
        <分段 项={[{ 标签: '全部' }, { 标签: '已启用' }, { 标签: '已停用' }, { 标签: 'container_restart' }, { 标签: 'image_update_check' }]}
          当前={筛选} 变更={设筛选} />
        <div className="spacer" />
        <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 刷新() }}><图标 名="刷新" 尺寸={15} /></button>
        <button className="btn btn-primary" onClick={() => 设草稿({ ...空草稿 })}>
          <图标 名="加号" 尺寸={15} />新建任务
        </button>
      </div>
    </div>

    {勾选.size > 0 && <div className="toolbar">
      <div className="toolbar-row">
        <span className="chip chip-green">已选 {勾选.size} 项</span>
        <button className="btn" onClick={() => 设勾选(new Set())}>清空</button>
        <div className="spacer" />
        <button className="btn" onClick={() => 批量('enable')}>批量启用</button>
        <button className="btn" onClick={() => 批量('disable')}>批量停用</button>
        <button className="btn" onClick={() => 批量('run')}>批量执行</button>
        <button className="btn btn-danger" onClick={() => 批量('delete')}>批量删除</button>
      </div>
    </div>}

    {草稿 && <div className="modal-mask" onClick={() => 设草稿(null)}>
      <div className="modal" style={{ width: 'min(560px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="定时任务">
        <div className="modal-head">
          <h3 className="modal-title">{草稿.id ? '编辑任务' : '新建定时任务'}</h3>
          <button className="icon-btn" onClick={() => 设草稿(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <label className="form-field">
            <span className="form-label">任务名称<em className="req">*</em></span>
            <input className="input" value={草稿.name} onChange={e => 设草稿({ ...草稿, name: e.target.value })} placeholder="例如：每日清理构建缓存" />
          </label>
          <label className="form-field">
            <span className="form-label">任务类型</span>
            <select className="input" value={草稿.taskType}
              onChange={e => 设草稿({ ...草稿, taskType: e.target.value, target: '' })}>
              {任务类型.map(t => <option key={t.值} value={t.值}>{t.标签}</option>)}
            </select>
          </label>
          {当前类型?.需要目标 && <label className="form-field">
            <span className="form-label">目标容器<em className="req">*</em></span>
            <select className="input" value={草稿.target} onChange={e => 设草稿({ ...草稿, target: e.target.value })}>
              <option value="">选择容器…</option>
              {容器列表.map(c => <option key={c.Id} value={(c.Names?.[0] || '').replace(/^\//, '')}>
                {(c.Names?.[0] || '').replace(/^\//, '')} ({c.State})
              </option>)}
            </select>
            <span className="form-hint">可在下方直接填写多个容器名,用逗号分隔</span>
          </label>}
          {当前类型?.需要目标 && <label className="form-field">
            <span className="form-label">或手动填写目标(支持多个)</span>
            <input className="input" value={草稿.target} onChange={e => 设草稿({ ...草稿, target: e.target.value })} placeholder="容器A, 容器B" />
          </label>}
          {草稿.taskType === 'build_cache_prune' && <label className="form-field">
            <span className="form-label">清理参数</span>
            <select className="input" value={草稿.payload} onChange={e => 设草稿({ ...草稿, payload: e.target.value })}>
              <option value="">仅清理未使用的构建缓存</option>
              <option value={'{"all":true}'}>清理全部构建缓存(含仍被引用的层)</option>
            </select>
          </label>}
          <label className="form-field">
            <span className="form-label">调度表达式<em className="req">*</em></span>
            <input className="input" value={草稿.schedule} onChange={e => 设草稿({ ...草稿, schedule: e.target.value })}
              placeholder="分 时 日 月 周,例如 0 3 * * *" style={{ fontFamily: 'var(--font-mono)' }} />
            <span className="form-hint">支持 5 段 cron、*/n、范围、列表,以及 @daily @hourly @weekly</span>
            {草稿.schedule.trim() && <div style={{ marginTop: 4, alignSelf: 'stretch' }}>
              <span className={预览 && !预览.valid ? 'chip chip-red' : 'chip chip-green'}>
                {预览中 ? '校验中…' : (预览 ? (预览.valid ? 预览.describe : '表达式无效') : 描述草稿)}
              </span>
              {预览?.valid && 预览.next.length > 0 && <div style={{ marginTop: 6, fontSize: '.7rem', color: 'var(--ink-2)' }}>
                <div style={{ fontWeight: 600, marginBottom: 3 }}>{预览.message}</div>
                {预览.next.map((t, i) => <div key={i} style={{ fontFamily: 'var(--font-mono)' }}>
                  {new Date(t).toLocaleString('zh-CN', { hour12: false })}</div>)}
              </div>}
              {预览 && !预览.valid && <div style={{ marginTop: 4, fontSize: '.7rem', color: 'var(--red-500)' }}>{预览.message}</div>}
            </div>}
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {预设.map(p => <button key={p.值} className="chip chip-gray" style={{ cursor: 'pointer', border: 0 }}
              onClick={() => 设草稿({ ...草稿, schedule: p.值 })}>{p.标签}</button>)}
          </div>
          <label className="form-field">
            <span className="form-label">启用</span>
            <input type="checkbox" checked={草稿.enabled} onChange={e => 设草稿({ ...草稿, enabled: e.target.checked })} />
          </label>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => 设草稿(null)}>取消</button>
          <button className="btn btn-primary" disabled={提交中 || !草稿.name.trim() || (当前类型?.需要目标 && !草稿.target.trim())} onClick={保存}>
            {提交中 ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>}

    {历史任务 && <div className="modal-mask" onClick={() => 设历史任务(null)}>
      <div className="modal" style={{ width: 'min(760px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="执行历史">
        <div className="modal-head">
          <h3 className="modal-title">执行历史 · {历史任务.name}</h3>
          <button className="icon-btn" onClick={() => 设历史任务(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          {历史.length === 0 ? <div className="palette-empty">还没有执行记录</div>
            : 历史.map(r => <div key={r.id} className="history-row">
              <span className="history-time">{时间(r.startedAt)}</span>
              <span className={`chip ${r.status === '成功' ? 'chip-green' : 'chip-red'}`}>{r.status}</span>
              <span className="chip chip-gray">{r.manual ? '手动' : '定时'}</span>
              <span style={{ flex: 1, fontSize: '.74rem', color: 'var(--ink-2)' }}>{r.message || '-'}</span>
            </div>)}
        </div>
        <div className="modal-foot"><button className="btn btn-primary" onClick={() => 设历史任务(null)}>关闭</button></div>
      </div>
    </div>}

    <div className="table-card">
      <table className="data">
        <thead><tr>
          <th className="col-check"><input type="checkbox" aria-label="全选"
            checked={显示.length > 0 && 显示.every(t => 勾选.has(t.id))}
            onChange={e => 设勾选(e.target.checked ? new Set(显示.map(t => t.id)) : new Set())} /></th>
          <th style={{ width: '200px' }}>名称</th>
          <th style={{ width: '130px' }}>类型</th>
          <th>目标</th>
          <th style={{ width: '150px' }}>调度</th>
          <th style={{ width: '130px' }}>下次执行</th>
          <th style={{ width: '130px' }}>上次结果</th>
          <th style={{ width: '70px' }}>启用</th>
          <th style={{ width: '140px' }}>操作</th>
        </tr></thead>
        <tbody>
          {载入中 && <tr><td colSpan={9} style={{ textAlign: 'center', padding: 40, color: 'var(--ink-4)' }}>加载中…</td></tr>}
          {!载入中 && 显示.length === 0 && <tr><td colSpan={9} style={{ textAlign: 'center', padding: 50 }}>
            <图标 名="时钟" 尺寸={26} />
            <div style={{ marginTop: 8, color: 'var(--ink-2)' }}>{列表.length ? '没有匹配的任务' : '暂无定时任务'}</div>
            <div style={{ marginTop: 4, fontSize: '.74rem', color: 'var(--ink-4)' }}>
              {列表.length ? '换个关键字或筛选条件' : '创建任务后，系统会按调度计划在后台执行'}
            </div>
          </td></tr>}
          {显示.map(t => <tr key={t.id}>
            <td className="col-check cell-check"><input type="checkbox" aria-label="选择"
              checked={勾选.has(t.id)} onChange={() => 切勾选(t.id)} /></td>
            <td><span style={{ fontWeight: 600 }}>{t.name}</span></td>
            <td><span className="chip chip-blue">{t.taskTypeLabel || 类型中文[t.taskType] || t.taskType}</span></td>
            <td><span className="mono-nowrap" title={t.target}>{t.target || '-'}</span></td>
            <td>
              <div className="mono-nowrap" style={{ fontSize: '.74rem' }}>{t.schedule}</div>
              <div style={{ fontSize: '.68rem', color: 'var(--ink-4)' }}>{t.describe}</div>
            </td>
            <td>{t.enabled ? 时间(t.nextRun) : <span style={{ color: 'var(--ink-4)' }}>未启用</span>}</td>
            <td>
              {t.lastStatus
                ? <span className="status-inline" title={t.lastError || ''}>
                  <span className={`dot ${t.lastStatus === '成功' ? '' : 'red'}`} />
                  <span style={{ color: t.lastStatus === '成功' ? 'var(--ink-2)' : 'var(--red-500)' }}>
                    {t.lastStatus} · {时间(t.lastRun)}
                  </span>
                </span>
                : <span style={{ color: 'var(--ink-4)' }}>尚未执行</span>}
            </td>
            <td><input type="checkbox" checked={t.enabled} aria-label={`启用 ${t.name}`}
              onChange={e => {
                const 目标状态 = e.target.checked
                void 执行('toggle', async () => { await api.启用任务(t.id, 目标状态); await 刷新() })
              }} /></td>
            <td>
              <div className="row-actions">
                <button className="icon-btn is-blue" title="立即运行一次"
                  onClick={() => void 执行('run', async () => { await api.执行任务(t.id); await 刷新() }, `「${t.name}」执行成功`)}>
                  <图标 名="重放" 尺寸={13} />
                </button>
                <button className="icon-btn" title="执行历史" onClick={() => 打开历史(t)}><图标 名="时钟" 尺寸={13} /></button>
                <button className="icon-btn" title="编辑" onClick={() => 设草稿({
                  id: t.id, name: t.name, taskType: t.taskType || 'container_restart',
                  target: t.target, payload: t.payload || '', schedule: t.schedule, enabled: t.enabled,
                })}><图标 名="编辑" 尺寸={13} /></button>
                <button className="icon-btn is-red" title="删除" onClick={() => {
                  if (!window.confirm(`确定删除任务「${t.name}」吗?`)) return
                  void 执行('del', async () => { await api.删除任务(t.id); await 刷新() }, '任务已删除')
                }}><图标 名="删除" 尺寸={13} /></button>
              </div>
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>
}