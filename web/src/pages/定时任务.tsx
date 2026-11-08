import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 定时任务, 容器, 编排项目 } from '../types'
import { 统计行, 搜索框, 分段, 用操作, 提示条 } from '../ui'
import { 图标 } from '../icons'

const 动作中文: Record<string, string> = { start: '启动', stop: '停止', restart: '重启' }

function 时间(s?: string): string {
  if (!s) return '-'
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return '-'
  const 今 = new Date()
  const 同一天 = d.toDateString() === 今.toDateString()
  const 时 = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  return 同一天 ? `今天 ${时}` : `${d.getMonth() + 1}/${d.getDate()} ${时}`
}

type 草稿 = {
  id?: number
  name: string
  kind: 'container' | 'compose'
  target: string
  action: 'start' | 'stop' | 'restart'
  schedule: string
  enabled: boolean
}

const 空草稿: 草稿 = { name: '', kind: 'container', target: '', action: 'restart', schedule: '0 4 * * *', enabled: true }

// 与后端一致的轻量 cron 描述(仅用于输入时的即时提示)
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
  if (数字(分) !== null) return '自定义'
  return '表达式无效'
}

export function 定时任务页() {
  const [列表, 设列表] = useState<定时任务[]>([])
  const [容器, 设容器] = useState<容器[]>([])
  const [项目, 设项目] = useState<编排项目[]>([])
  const [搜索, 设搜索] = useState('')
  const [筛选, 设筛选] = useState('全部')
  const [草稿, 设草稿] = useState<草稿 | null>(null)
  const [提交中, 设提交中] = useState(false)
  const [载入中, 设载入中] = useState(true)
  const { 错误, 消息, 执行 } = 用操作()

  const 刷新 = () => {
    设载入中(true)
    Promise.all([api.任务列表(), api.容器列表(), api.项目列表()])
      .then(([t, c, p]) => { 设列表(t); 设容器(c); 设项目(p) })
      .catch(e => 执行('load', () => Promise.reject(e)))
      .finally(() => 设载入中(false))
  }
  useEffect(() => { 刷新() }, [])

  const 显示 = 列表.filter(t =>
    (筛选 === '全部' || (筛选 === '已启用' ? t.enabled : 筛选 === '已停用' ? !t.enabled : t.kind === 筛选)) &&
    (!搜索 || t.name.includes(搜索) || t.target.includes(搜索) || t.schedule.includes(搜索)))

  const 描述草稿 = 草稿 ? 描述(草稿.schedule) : ''
  const 启用数 = 列表.filter(t => t.enabled).length
  const 容器任务 = 列表.filter(t => t.kind === 'container').length
  const 失败数 = 列表.filter(t => t.lastStatus === '失败').length

  async function 保存() {
    if (!草稿) return
    if (!草稿.name.trim() || !草稿.target.trim()) return
    设提交中(true)
    const 成功 = await 执行('save', async () => {
      const 载荷 = { name: 草稿.name.trim(), kind: 草稿.kind, target: 草稿.target, action: 草稿.action, schedule: 草稿.schedule, enabled: 草稿.enabled }
      if (草稿.id) await api.更新任务(草稿.id, 载荷)
      else await api.创建任务(载荷)
      await 刷新()
    }, 草稿.id ? '任务已保存' : '任务已创建')
    设提交中(false)
    if (成功) 设草稿(null)
  }

  return <div className="page">
    <提示条 错误={错误} 消息={消息} />
    <统计行 列数={4} 项={[
      { 图标名: '时钟', 值: 列表.length, 标签: '全部任务', 提示: '已登记的后台调度', 色调: 'blue' },
      { 图标名: '勾选圆', 值: 启用数, 标签: '已启用', 提示: `共 ${列表.length} 个`, 色调: 'green' },
      { 图标名: '容器', 值: 容器任务, 标签: '容器任务', 提示: `${列表.length - 容器任务} 个编排任务`, 色调: 'green' },
      { 图标名: '警告圆', 值: 失败数, 标签: '最近失败', 提示: 失败数 ? '检查目标是否还在' : '最近运行正常', 色调: 失败数 ? 'red' : 'gray' },
    ]} />

    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索任务名称、目标或表达式..." 值={搜索} 变更={设搜索} />
        <分段 项={[{ 标签: '全部' }, { 标签: '已启用' }, { 标签: '已停用' }, { 标签: 'container' }, { 标签: 'compose' }]}
          当前={筛选} 变更={设筛选} />
        <div className="spacer" />
        <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 刷新() }}><图标 名="刷新" 尺寸={15} /></button>
        <button className="btn btn-primary" onClick={() => 设草稿({ ...空草稿 })}>
          <图标 名="加号" 尺寸={15} />新建任务
        </button>
      </div>
    </div>

    {草稿 && <div className="modal-mask" onClick={() => 设草稿(null)}>
      <div className="modal" style={{ width: 'min(560px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="定时任务">
        <div className="modal-head">
          <h3 className="modal-title">{草稿.id ? '编辑任务' : '新建任务'}</h3>
          <button className="icon-btn" onClick={() => 设草稿(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <label className="form-field">
            <span className="form-label">任务名称<em className="req">*</em></span>
            <input className="input" value={草稿.name} onChange={e => 设草稿({ ...草稿, name: e.target.value })} placeholder="例如 每天重启网盘" />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label className="form-field">
              <span className="form-label">类型</span>
              <select className="input" value={草稿.kind}
                onChange={e => 设草稿({ ...草稿, kind: e.target.value as 'container' | 'compose', target: '' })}>
                <option value="container">容器</option>
                <option value="compose">编排项目</option>
              </select>
            </label>
            <label className="form-field">
              <span className="form-label">动作</span>
              <select className="input" value={草稿.action}
                onChange={e => 设草稿({ ...草稿, action: e.target.value as 'start' | 'stop' | 'restart' })}>
                <option value="start">启动</option>
                <option value="stop">停止</option>
                <option value="restart">重启</option>
              </select>
            </label>
          </div>
          <label className="form-field">
            <span className="form-label">执行目标<em className="req">*</em></span>
            {草稿.kind === 'container'
              ? <select className="input" value={草稿.target} onChange={e => 设草稿({ ...草稿, target: e.target.value })}>
                <option value="">选择容器…</option>
                {容器.map(c => <option key={c.Id} value={(c.Names?.[0] || '').replace(/^\//, '')}>
                  {(c.Names?.[0] || '').replace(/^\//, '')} ({c.State})
                </option>)}
              </select>
              : <select className="input" value={草稿.target} onChange={e => 设草稿({ ...草稿, target: e.target.value })}>
                <option value="">选择编排项目…</option>
                {项目.map(p => <option key={p.name} value={p.name}>{p.name} ({p.status})</option>)}
              </select>}
          </label>
          <label className="form-field">
            <span className="form-label">cron 表达式<em className="req">*</em></span>
            <input className="input" value={草稿.schedule} onChange={e => 设草稿({ ...草稿, schedule: e.target.value })}
              placeholder="分 时 日 月 周,例如 0 4 * * *" style={{ fontFamily: 'var(--font-mono)' }} />
            <span className="form-hint">分 时 日 月 周;支持 * / */n / a-b / 列表,以及 @daily @hourly @weekly</span>
            {草稿.schedule.trim() && <span
              className={描述草稿 === '表达式无效' || 描述草稿.startsWith('表达式无效') ? 'chip chip-red' : 'chip chip-green'}
              style={{ alignSelf: 'flex-start', marginTop: 4 }}>
              {描述草稿}
            </span>}
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {[['每天 04:00', '0 4 * * *'], ['每 6 小时', '0 */6 * * *'], ['每小时', '@hourly'], ['每 15 分钟', '*/15 * * * *'], ['每周一 03:00', '0 3 * * 1']].map(([标签, 值]) =>
              <button key={值} className="chip chip-gray" style={{ cursor: 'pointer', border: 0 }}
                onClick={() => 设草稿({ ...草稿, schedule: 值 })}>{标签}</button>)}
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => 设草稿(null)}>取消</button>
          <button className="btn btn-primary" disabled={提交中 || !草稿.name.trim() || !草稿.target.trim()} onClick={保存}>
            {提交中 ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>}

    <div className="table-card">
      <table className="data">
        <thead><tr>
          <th style={{ width: '220px' }}>任务名称</th>
          <th style={{ width: '110px' }}>类型</th>
          <th>目标</th>
          <th style={{ width: '80px' }}>动作</th>
          <th style={{ width: '150px' }}>调度</th>
          <th style={{ width: '130px' }}>下次执行</th>
          <th style={{ width: '130px' }}>上次结果</th>
          <th style={{ width: '70px' }}>启用</th>
          <th style={{ width: '110px' }}>操作</th>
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
            <td><span style={{ fontWeight: 600 }}>{t.name}</span></td>
            <td><span className={`chip ${t.kind === 'container' ? 'chip-green' : 'chip-blue'}`}>{t.kind === 'container' ? '容器' : '编排'}</span></td>
            <td><span className="mono-nowrap" title={t.target}>{t.target}</span></td>
            <td>{动作中文[t.action] || t.action}</td>
            <td>
              <div className="mono-nowrap" style={{ fontSize: '.74rem' }}>{t.schedule}</div>
              <div style={{ fontSize: '.68rem', color: 'var(--ink-4)' }}>{t.describe}</div>
            </td>
            <td>{t.enabled ? 时间(t.nextRun) : <span style={{ color: 'var(--ink-4)' }}>未启用</span>}</td>
            <td>
              {t.lastStatus
                ? <span className={`status-inline`} title={t.lastError || ''}>
                  <span className={`dot ${t.lastStatus === '成功' ? '' : 'red'}`} />
                  <span style={{ color: t.lastStatus === '成功' ? 'var(--ink-2)' : 'var(--red-500)' }}>
                    {t.lastStatus} · {时间(t.lastRun)}
                  </span>
                </span>
                : <span style={{ color: 'var(--ink-4)' }}>尚未执行</span>}
            </td>
            <td>
              <input type="checkbox" checked={t.enabled} aria-label={`启用 ${t.name}`}
                onChange={e => {
                  // 先取值再进异步,避免受控 checkbox 被 React 重置后读到旧值
                  const 目标状态 = e.target.checked
                  void 执行('toggle', async () => { await api.启用任务(t.id, 目标状态); await 刷新() })
                }} />
            </td>
            <td>
              <div className="row-actions">
                <button className="icon-btn is-blue" title="立即执行"
                  onClick={() => void 执行('run', async () => { await api.执行任务(t.id); await 刷新() }, `「${t.name}」执行成功`)}>
                  <图标 名="重放" 尺寸={13} />
                </button>
                <button className="icon-btn" title="编辑" onClick={() => 设草稿({
                  id: t.id, name: t.name, kind: t.kind, target: t.target, action: t.action, schedule: t.schedule, enabled: t.enabled,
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