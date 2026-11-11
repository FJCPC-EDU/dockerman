import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 容器 } from '../types'
import { 资源页 } from '../资源页'
import { 名称单元格, 状态文字, 操作按钮组, 详情面板, 用操作, 提示条, 表单弹窗 } from '../ui'
import { 终端弹窗 } from '../终端'
import { 图标 } from '../icons'

type 端口信息 = { IP: string; PrivatePort: number; PublicPort: number; Type: string }
type 行 = { id: string; 名: string; 短ID: string; 镜像: string; 状态: string; 资源: string; 端口: string; 端口列表: 端口信息[]; 自身: boolean; 备注: string }

// 对照原项目 PortLinksCell:公开 TCP 端口渲染成 http(s)://<当前 hostname>:<port> 链接。
// 按 PublicPort:PrivatePort 去重(IPv4/IPv6 两条),443/8443 用 https,UDP 无网页地址。
function 构造端口链接(ports: 端口信息[]): { label: string; url: string }[] {
  const seen = new Set<string>()
  const out: { label: string; url: string }[] = []
  const host = window.location.hostname || '127.0.0.1'
  const authority = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  for (const p of ports || []) {
    if (!p.PublicPort || String(p.Type || 'tcp').toLowerCase() !== 'tcp') continue
    const key = `${p.PublicPort}:${p.PrivatePort}`
    if (seen.has(key)) continue
    seen.add(key)
    const scheme = p.PublicPort === 443 || p.PublicPort === 8443 ? 'https' : 'http'
    out.push({ label: key, url: `${scheme}://${authority}:${p.PublicPort}` })
  }
  return out
}

function 端口单元格({ 文本, 端口列表 }: { 文本: string; 端口列表: 端口信息[] }) {
  const 链接 = 构造端口链接(端口列表)
  if (链接.length === 0) return <span className="mono-link" title={文本 === '-' ? '无公开端口' : 文本}>{文本}</span>
  if (链接.length === 1) return <a className="mono-link port-jump" href={链接[0].url} target="_blank" rel="noopener noreferrer"
    title={`打开 ${链接[0].url}`}>{链接[0].label} ↗</a>
  return <div className="port-cell-multi" tabIndex={0} aria-label={`${链接.length} 个公开端口,聚焦查看`}>
    <span className="mono-link">{链接[0].label} +{链接.length - 1}</span>
    <div className="port-popover">
      <div className="port-popover-title">点击端口打开内网地址</div>
      {链接.map(l => <a key={l.url} className="port-jump" href={l.url} target="_blank" rel="noopener noreferrer"
        title={l.url}>{l.label} → {l.url}</a>)}
    </div>
  </div>
}

const 演示行: 行[] = [
  { id: 'demo-47754c7abc32', 名: 'cli-proxy-api', 短ID: '47754c7abc32', 镜像: 'eceasy/cli-proxy-api:latest', 状态: '运行中', 资源: '-', 端口: '8317:8317', 端口列表: [{ IP: '0.0.0.0', PrivatePort: 8317, PublicPort: 8317, Type: 'tcp' }], 自身: false, 备注: '' },
  { id: 'demo-f13be0ea69ee', 名: 'cookiecloud-app', 短ID: 'f13be0ea69ee', 镜像: 'easychen/cookiecloud:latest', 状态: '运行中', 资源: '-', 端口: '8088:8088', 端口列表: [{ IP: '0.0.0.0', PrivatePort: 8088, PublicPort: 8088, Type: 'tcp' }], 自身: false, 备注: '' },
  { id: 'demo-2412781bb618', 名: 'cpa-manager-plus', 短ID: '2412781bb618', 镜像: 'seakee/cpa-manager-plus:latest', 状态: '运行中', 资源: '-', 端口: '18317:18317', 端口列表: [{ IP: '0.0.0.0', PrivatePort: 18317, PublicPort: 18317, Type: 'tcp' }], 自身: false, 备注: '' },
  { id: 'demo-a4bee46487e7', 名: 'daidai-panel', 短ID: 'a4bee46487e7', 镜像: 'linzixuanzz/daidai-panel:latest', 状态: '运行中', 资源: '-', 端口: '5700:5700', 端口列表: [{ IP: '0.0.0.0', PrivatePort: 5700, PublicPort: 5700, Type: 'tcp' }], 自身: false, 备注: '' },
  { id: 'demo-0267749afb5d', 名: 'dockerman', 短ID: '0267749afb5d', 镜像: 'ghcr.io/wjma-git/dockerman:latest', 状态: '运行中', 资源: '-', 端口: '8081:8080', 端口列表: [{ IP: '0.0.0.0', PrivatePort: 8080, PublicPort: 8081, Type: 'tcp' }], 自身: false, 备注: '' },
  { id: 'demo-9ed1009e782a', 名: 'stars-manager', 短ID: '9ed1009e782a', 镜像: 'ghcr.io/示例/stars-manager:latest', 状态: '运行中', 资源: '-', 端口: '3000:3000', 端口列表: [{ IP: '0.0.0.0', PrivatePort: 3000, PublicPort: 3000, Type: 'tcp' }], 自身: false, 备注: '' },
  { id: 'demo-a57e39b95d6b', 名: 'heart-rate-relay', 短ID: 'a57e39b95d6b', 镜像: 'mawjgit/heart-rate-share:latest', 状态: '运行中', 资源: '-', 端口: '8765:8765', 端口列表: [{ IP: '0.0.0.0', PrivatePort: 8765, PublicPort: 8765, Type: 'tcp' }], 自身: false, 备注: '' },
  { id: 'demo-4d121a5b9b7c', 名: 'litepan', 短ID: '4d121a5b9b7c', 镜像: 'ponphil/litepan:beta', 状态: '运行中', 资源: '-', 端口: '5211:5211', 端口列表: [{ IP: '0.0.0.0', PrivatePort: 5211, PublicPort: 5211, Type: 'tcp' }], 自身: false, 备注: '' },
  { id: 'demo-a0e25f0b9252', 名: 'sun-panel', 短ID: 'a0e25f0b9252', 镜像: 'hslr/sun-panel:beta', 状态: '运行中', 资源: '-', 端口: '3002:3002', 端口列表: [{ IP: '0.0.0.0', PrivatePort: 3002, PublicPort: 3002, Type: 'tcp' }], 自身: false, 备注: '' },
]

// 由容器 Created 时间戳算已运行时长(替代写死的「运行中」)。
function 运行时长(created: number): string {
  if (!created) return '-'
  const 秒 = Math.max(0, Math.floor(Date.now() / 1000 - created))
  if (秒 < 60) return 秒 + ' 秒'
  if (秒 < 3600) return Math.floor(秒 / 60) + ' 分钟'
  if (秒 < 86400) return Math.floor(秒 / 3600) + ' 小时'
  return Math.floor(秒 / 86400) + ' 天'
}

export function 容器页() {
  const [实时, 设实时] = useState<容器[] | null>(null)
  const [选中, 设选中] = useState(0)
  const [日志, 设日志] = useState<string>('')
  const [新建中, 设新建中] = useState(false)
  const [提交中, 设提交中] = useState(false)
  const [终端目标, 设终端目标] = useState<{ id: string; name: string } | null>(null)
  const [自身ID, 设自身ID] = useState('')
  const [资源表, 设资源表] = useState<Record<string, string>>({})
  const [备注表, 设备注表] = useState<Record<string, string>>({})
  const [备注编辑, 设备注编辑] = useState<{ name: string; value: string } | null>(null)
  const [备注提交中, 设备注提交中] = useState(false)
  const { 错误, 消息, 忙, 执行, 设错误, 设消息 } = 用操作()

  const 刷新 = () => {
    api.容器列表().then(设实时).catch(e => 执行('load', () => Promise.reject(e)))
    api.容器备注().then(设备注表).catch(() => {})
  }
  useEffect(() => {
    刷新()
    // 面板自身的容器要禁止危险操作
    api.自更新信息().then(i => 设自身ID(i.containerId)).catch(() => {})
  }, [])

  // 拉一次运行中容器的资源采样,填「资源」列
  useEffect(() => {
    const 运行 = (实时 ?? []).filter(c => c.State === 'running')
    if (!运行.length) return
    let 取消 = false
    Promise.all(运行.map(async c => {
      try {
        const s = await api.容器资源(c.Id)
        const 内存 = s.mem >= 1024 ** 3 ? (s.mem / 1024 ** 3).toFixed(2) + 'G' : Math.round(s.mem / 1024 ** 2) + 'M'
        return [c.Id, `${s.cpu.toFixed(1)}% · ${内存}`] as const
      } catch { return [c.Id, '-'] as const }
    })).then(结果 => { if (!取消) 设资源表(Object.fromEntries(结果)) })
    return () => { 取消 = true }
  }, [实时])

  const 行: 行[] = 实时 && 实时.length > 0
    ? 实时.map(c => ({
        id: c.Id,
        名: (c.Names?.[0] || '').replace(/^\//, '') || c.Id.slice(0, 12),
        短ID: c.Id.slice(0, 12),
        镜像: c.Image,
        状态: c.State === 'running' ? '运行中' : c.State === 'paused' ? '已暂停' : '已停止',
        自身: c.Id === 自身ID,
        资源: 资源表[c.Id] ?? '-',
        端口: c.Ports?.[0] ? `${c.Ports[0].PublicPort}:${c.Ports[0].PrivatePort}` : '-',
        端口列表: c.Ports ?? [],
        备注: 备注表[(c.Names?.[0] || '').replace(/^\//, '')] ?? '',
      }))
    : 演示行

  const 行对象 = 实时?.[选中] ?? null

  // 选中行变化时拉取真实日志
  useEffect(() => {
    if (!行对象) { 设日志(''); return }
    设日志('')
    api.容器日志(行对象.Id).then(r => 设日志(r.logs)).catch(e => 设日志('读取日志失败: ' + e.message))
  }, [行对象?.Id])

  const 运行中 = 行.filter(r => r.状态 === '运行中').length
  const 已完成 = 行.length - 运行中

  function 动作(目标: 行, action: string, 成功文案: string) {
    const 容器对象 = 实时?.[行.indexOf(目标)]
    if (!容器对象) { void 执行(action, () => Promise.reject(new Error('当前引擎里没有这个容器,无法操作'))) ; return }
    void 执行(action, async () => { await api.容器操作(容器对象.Id, action); await 刷新() }, 成功文案)
  }

  async function 保存备注() {
    if (!备注编辑) return
    设备注提交中(true)
    const 成功 = await 执行('remark', async () => {
      await api.保存容器备注(备注编辑.name, 备注编辑.value)
      设备注表(await api.容器备注())
      设备注编辑(null)
    }, '备注已保存')
    设备注提交中(false)
    return 成功
  }

  async function 更新容器(目标: 行) {
    if (目标.自身) { 设错误('不能重建面板自身容器,请用设置页的「检查并更新」'); return }
    if (!window.confirm(`将拉取「${目标.镜像}」的最新版本并重建容器「${目标.名}」。重建期间该容器会短暂中断。继续吗?`)) return
    const 容器对象 = 实时?.[行.indexOf(目标)]
    if (!容器对象) return
    await 执行('update', async () => {
      const r = await api.重建容器(容器对象.Id, true)
      设消息(r.message + ':' + r.steps.map(s => s.step).join(' → '))
      await 刷新()
    })
  }

  async function 批量(action: 'start' | 'stop' | 'restart' | 'kill', 行s: 行[]) {
    const ids = 行s.map(r => r.id).filter(Boolean)
    if (!ids.length) return
    const 文案 = { start: '启动', stop: '停止', restart: '重启', kill: '强制停止' }[action]
    if (!window.confirm(`确定${文案}选中的 ${ids.length} 个容器吗?`)) return
    await 执行('batch', async () => {
      const r = await api.批量容器操作(ids, action)
      if (r.failed?.length) 设错误(`部分失败: ${r.failed.join('; ')}`)
      else 设消息(`已${文案} ${r.ok} 个容器`)
      await 刷新()
    })
  }

  async function 清理已停止() {
    if (!window.confirm('确定删除所有已停止的容器吗?此操作不可撤销。')) return
    await 执行('prune', async () => {
      const r = await api.清理('containers')
      设消息(`已清理 ${r.deleted} 个容器` + (r.spaceReclaimed ? `,释放 ${r.spaceReclaimed} B` : ''))
      await 刷新()
    })
  }

  function 删除(目标: 行) {
    const 容器对象 = 实时?.[行.indexOf(目标)]
    if (!容器对象) return
    if (!window.confirm(`确定删除容器「${目标.名}」吗?运行中的容器会被强制终止,此操作不可撤销。`)) return
    void 执行('del', async () => { await api.删除容器(容器对象.Id, true); await 刷新() }, `容器「${目标.名}」已删除`)
  }

  const 日志行 = 日志.split('\n').filter(Boolean).slice(-40).map(l => {
    const m = /^(\S+)\s+(\S+)\s+(.*)$/.exec(l)
    return m ? { 谁: m[1], 时间: m[2], 内容: m[3] } : { 谁: 'log', 时间: '', 内容: l }
  })

  return <>
    {备注编辑 && <div className="modal-mask" onClick={() => 设备注编辑(null)}>
      <div className="modal" style={{ width: 'min(440px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="编辑容器备注">
        <div className="modal-head">
          <h3 className="modal-title">备注 · {备注编辑.name}</h3>
          <button className="icon-btn" onClick={() => 设备注编辑(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <label className="form-field">
            <span className="form-label">备注内容</span>
            <textarea className="input" rows={3} maxLength={128} value={备注编辑.value}
              placeholder="给这个容器加个说明..." onChange={e => 设备注编辑({ ...备注编辑, value: e.target.value })} />
            <span className="form-hint">最多 128 字;留空可清除</span>
          </label>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => 设备注编辑(null)}>取消</button>
          <button className="btn btn-primary" disabled={备注提交中} onClick={() => void 保存备注()}>
            {备注提交中 ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>}
    <提示条 错误={错误} 消息={消息} />
    {终端目标 && <终端弹窗 容器={终端目标} 关闭={() => 设终端目标(null)} />}
    {新建中 && <表单弹窗
      标题="新建容器"
      提交文案="创建"
      提交中={提交中}
      字段={[
        { 键: 'name', 标签: '容器名称', 占位: '例如 my-app', 提示: '留空则由 Docker 自动生成' },
        { 键: 'image', 标签: '镜像', 占位: '例如 alpine:3.19', 必填: true },
        { 键: 'ports', 标签: '端口映射', 占位: '8080:80,443:443', 提示: '逗号分隔,格式 宿主机:容器' },
        { 键: 'env', 标签: '环境变量', 占位: 'TZ=Asia/Shanghai,DEBUG=1', 提示: '逗号分隔,格式 KEY=VALUE' },
        { 键: 'restart', 标签: '重启策略', 占位: 'no / always / unless-stopped', 默认: 'unless-stopped' },
      ]}
      on取消={() => 设新建中(false)}
      on提交={async 值 => {
        设提交中(true)
        const 成功 = await 执行('create', async () => {
          await api.创建容器({
            name: 值.name.trim() || undefined,
            image: 值.image.trim(),
            ports: 值.ports ? 值.ports.split(',').map(s => s.trim()).filter(Boolean) : [],
            env: 值.env ? 值.env.split(',').map(s => s.trim()).filter(Boolean) : [],
            restart: 值.restart.trim() || 'no',
          })
          await 刷新()
        }, '容器已创建')
        设提交中(false)
        if (成功) 设新建中(false)
      }}
    />}
    <资源页 选中={选中} on选中={设选中} 配置={{
      统计: [
        { 图标名: '容器', 值: 行.length, 标签: '容器总数', 提示: `${行.length} 个匹配`, 色调: 'green' },
        { 图标名: '活动', 值: 运行中, 标签: '运行中', 提示: '实时采样', 色调: 'green' },
        { 图标名: '警告圆', 值: 0, 标签: '不健康', 提示: '需要关注', 色调: 'orange' },
        { 图标名: '方形', 值: 已完成, 标签: '已停止', 提示: '可清理', 色调: 'gray' },
        { 图标名: '端口', 值: 行.filter(r => r.端口 !== '-').length, 标签: '公开端口', 提示: '宿主机映射', 色调: 'blue' },
      ],
      统计列数: 5,
      单行工具栏: true,
      搜索占位: '搜索容器名称或镜像...',
      排序: '默认排序',
      排序选项: ['默认排序', '按名称', '按镜像', '按状态', '按端口'],
      on刷新: 刷新,
      可多选: true,
      批量操作: [
        { 标签: '批量启动', 图标: '播放', 执行: (行s) => void 批量('start', 行s) },
        { 标签: '批量停止', 图标: '停止', 执行: (行s) => void 批量('stop', 行s) },
        { 标签: '批量重启', 图标: '重放', 执行: (行s) => void 批量('restart', 行s) },
        { 标签: '强制停止', 图标: '停止', 危险: true, 执行: (行s) => void 批量('kill', 行s) },
      ],
      右侧: <button className="btn" onClick={() => void 清理已停止()} title="删除所有已停止的容器">
        <图标 名="删除" 尺寸={14} />清理已停止
      </button>,
      分组: [{ 项: [{ 标签: '全部', 数量: 行.length }, { 标签: '运行中', 数量: 运行中 }, { 标签: '其它', 数量: 0 }, { 标签: '已停止', 数量: 已完成 }] }],
      主按钮: { 标签: '新建容器', 图标: '加号', 点击: () => 设新建中(true) },
      列: [
        { 键: '名', 标题: '名称', 排序: true, 宽: '230px', 渲染: r => <名称单元格 图标名="容器" 名称={r.名} 副标题={r.短ID} /> },
        { 键: '备注', 标题: '备注', 宽: '150px', 渲染: r => <button className="link-mini" style={{ border: 0, background: 'transparent', padding: 0, textAlign: 'left' }}
          title="点击编辑备注" onClick={() => 设备注编辑({ name: r.名, value: r.备注 || '' })}>
          {r.备注 || <span style={{ color: 'var(--ink-4)' }}>+ 添加备注</span>}</button> },
        { 键: '镜像', 标题: '镜像', 排序: true, 宽: '210px', 渲染: r => <span className="mono">{r.镜像}</span> },
        { 键: '状态', 标题: '状态', 排序: true, 宽: '120px', 渲染: r => <状态文字 文本={r.状态} 色调={r.状态 === '运行中' ? 'green' : 'gray'} /> },
        { 键: '资源', 标题: '资源', 宽: '80px', 渲染: r => <span>{r.资源}</span> },
        { 键: '端口', 标题: '端口', 宽: '120px', 渲染: r => <端口单元格 文本={r.端口} 端口列表={r.端口列表 ?? []} /> },
        { 键: '操作', 标题: '操作', 宽: '110px', 渲染: (r, i) => <操作按钮组 项={[
          r.状态 === '运行中'
            ? { 图标名: '停止', 色调: 'red', 标题: '停止', 禁用: 忙 === 'stop', 点击: () => { 设选中(i); 动作(r, 'stop', `容器「${r.名}」已停止`) } }
            : { 图标名: '播放', 色调: 'green', 标题: '启动', 禁用: 忙 === 'start', 点击: () => { 设选中(i); 动作(r, 'start', `容器「${r.名}」已启动`) } },
          { 图标名: '重放', 色调: 'green', 标题: '重启', 禁用: 忙 === 'restart', 点击: () => { 设选中(i); 动作(r, 'restart', `容器「${r.名}」已重启`) } },
          ...(r.状态 === '已暂停'
            ? [{ 图标名: '播放', 色调: 'green' as const, 标题: '恢复', 禁用: 忙 === 'unpause', 点击: () => { 设选中(i); 动作(r, 'unpause', `容器「${r.名}」已恢复`) } }]
            : r.状态 === '运行中'
              ? [{ 图标名: '方形', 色调: 'orange' as const, 标题: '暂停', 禁用: 忙 === 'pause', 点击: () => { 设选中(i); 动作(r, 'pause', `容器「${r.名}」已暂停`) } }]
              : []),
          { 图标名: '下载', 色调: 'orange', 标题: '更新', 禁用: 忙 === 'update' || r.自身, 点击: () => { 设选中(i); void 更新容器(r) } },
          { 图标名: '删除', 色调: 'red', 标题: '删除', 禁用: r.自身, 点击: () => { 设选中(i); 删除(r) } },
        ]} /> },
      ],
      行,
      详情: (r) => <详情面板
        标题={r.名}
        副标题={r.镜像}
        图标名="容器"
        按钮={[
          { 标签: '停止', 图标名: '停止', 样式: 'danger', 点击: () => 动作(r, 'stop', `容器「${r.名}」已停止`) },
          { 标签: '重启', 图标名: '重放', 样式: 'warn' as const, 点击: () => 动作(r, 'restart', `容器「${r.名}」已重启`) },
          ...(r.状态 === '已暂停'
            ? [{ 标签: '恢复', 图标名: '播放', 样式: 'soft' as const, 点击: () => 动作(r, 'unpause', `容器「${r.名}」已恢复`) }]
            : r.状态 === '运行中'
              ? [{ 标签: '暂停', 图标名: '方形', 样式: 'soft' as const, 点击: () => 动作(r, 'pause', `容器「${r.名}」已暂停`) }]
              : []),
          { 标签: 'Logs', 图标名: '日志', 样式: 'blue' as const, 点击: () => 行对象 && api.容器日志(行对象.Id).then(x => 设日志(x.logs)).catch(() => {}) },
          { 标签: '导出日志', 图标名: '下载', 样式: 'blue' as const, 点击: () => { if (行对象) window.location.href = `/api/containers/${encodeURIComponent(行对象.Id)}/logs?tail=5000&download=1` } },
          { 标签: '终端', 图标名: '终端', 样式: 'blue', 点击: () => {
            if (r.状态 !== '运行中') { void 执行('term', () => Promise.reject(new Error('容器未运行,无法打开终端'))); return }
            设终端目标({ id: r.id, name: r.名 })
          } },
        ]}
        小卡={[{ 标签: '公开端口', 值: r.端口 === '-' ? '0' : '1' }, { 标签: '已运行时间', 值: r.状态 === '运行中' ? 运行时长(行对象?.Created ?? 0) : '-' }]}
        信息卡={[{ 标题: '端口 / 资源', 行: [{ 键: 'PORT', 值: r.端口 }, { 键: 'CPU', 值: r.资源 === '-' ? '-' : (r.资源.split(' · ')[0] || '-') }, { 键: 'MEM', 值: r.资源 === '-' ? '-' : (r.资源.split(' · ')[1] || '-') }, { 键: '备注', 值: r.备注 || '-' }] }]}
        日志={{ 标题: `容器日志${行对象 ? ' · ' + 行对象.Id.slice(0, 12) : ''}`, 实时: !!行对象, 行: 日志行 }}
      />,
    }} />
  </>
}