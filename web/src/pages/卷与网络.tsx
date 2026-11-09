import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 卷, 网络 } from '../types'
import { 资源页 } from '../资源页'
import { 名称单元格, 操作按钮组, 详情面板, 用操作, 提示条, 表单弹窗 } from '../ui'
import { 网络数据 } from '../data'

export function 数据卷页() {
  const [实时, 设实时] = useState<卷[] | null>(null)
  const [新建中, 设新建中] = useState(false)
  const [提交中, 设提交中] = useState(false)
  const [卷使用情况, 设卷使用情况] = useState<Record<string, { name: string; state: string; target: string }[]>>({})
  const { 错误, 消息, 执行, 设消息 } = 用操作()

  const 刷新 = () => Promise.all([api.卷列表(), api.卷使用情况()])
    .then(([v, u]) => { 设实时(v); 设卷使用情况(u) })
    .catch(e => 执行('load', () => Promise.reject(e)))
  useEffect(() => { 刷新() }, [])

  const 行 = (实时 ?? []).map(v => {
    const 关联 = 卷使用情况[v.Name] || []
    return { 名: v.Name, 驱动: v.Driver, 挂载点: v.Mountpoint, 容器数: 关联.length,
      使用中: 关联.length > 0, 关联, 时间: '-' }
  })
  const 使用数 = 行.filter(r => r.使用中).length
  const 本地驱动数 = 行.filter(r => r.驱动 === 'local').length

  function 删除(r: { 名: string; 使用中?: boolean }) {
    if (r.使用中) { void 执行('del', () => Promise.reject(new Error('卷正被容器挂载,请先停止并移除相关容器'))); return }
    if (!window.confirm(`确定删除数据卷「${r.名}」吗?卷内数据会永久丢失,此操作不可撤销。`)) return
    void 执行('del', async () => { await api.删除卷(r.名); await 刷新() }, `数据卷「${r.名}」已删除`)
  }

  async function 复制挂载点(路径: string) {
    try {
      await navigator.clipboard.writeText(路径)
      设消息(`已复制:${路径}`)
    } catch {
      void 执行('copy', () => Promise.reject(new Error('浏览器拒绝了剪贴板访问')))
    }
  }

  async function 批量删卷(列表: { 名: string }[]) {    if (!列表.length) return
    if (!window.confirm(`确定删除 ${列表.length} 个数据卷吗?卷内数据会永久丢失,不可撤销。`)) return
    await 执行('bulk', async () => {
      const 失败: string[] = []
      for (const it of 列表) {
        try { await api.删除卷(it.名) } catch (e) { 失败.push(it.名 + ': ' + (e as Error).message) }
      }
      await 刷新()
      if (失败.length) throw new Error('部分删除失败: ' + 失败.join(';'))
    }, '选中的数据卷已删除')
  }

  return <>
    <提示条 错误={错误} 消息={消息} />
    {新建中 && <表单弹窗 标题="新建数据卷" 提交文案="创建" 提交中={提交中}
      字段={[{ 键: 'name', 标签: '卷名称', 占位: '例如 app-data', 必填: true },
        { 键: 'driver', 标签: '驱动', 默认: 'local', 提示: '通常保持 local' }]}
      on取消={() => 设新建中(false)}
      on提交={async 值 => {
        设提交中(true)
        const 成功 = await 执行('create', async () => {
          await api.创建卷(值.name.trim(), 值.driver.trim() || 'local')
          await 刷新()
        }, '数据卷已创建')
        设提交中(false)
        if (成功) 设新建中(false)
      }} />}
    <资源页 配置={{
      统计: [
        { 图标名: '数据卷', 值: 行.length, 标签: '数据卷', 提示: `${行.length} 个匹配`, 色调: 'blue' },
        { 图标名: '容器', 值: 使用数, 标签: '使用中', 提示: '被容器挂载', 色调: 'green' },
        { 图标名: '删除', 值: 行.length - 使用数, 标签: '未使用', 提示: '可清理候选', 色调: 'gray' },
        { 图标名: '数据卷', 值: 本地驱动数, 标签: 'local 驱动', 提示: '本机存储', 色调: 'blue' },
      ],
      单行工具栏: true,
      搜索占位: '搜索卷名称...',
      排序: '默认排序',
      排序选项: ['默认排序', '按名称', '按驱动', '按挂载点'],
      on刷新: 刷新,
      分组: [{ 项: [{ 标签: '全部' }, { 标签: '已使用' }, { 标签: '未使用' }] }],
      可多选: true,
      批量操作: [{ 标签: '批量删除', 图标: '删除', 危险: true, 执行: (行s) => void 批量删卷(行s) }],
      主按钮: { 标签: '新建卷', 图标: '加号', 点击: () => 设新建中(true) },
      列: [
        { 键: '名', 标题: '名称', 排序: true, 宽: '200px', 渲染: r => <名称单元格 图标名="数据卷" 色调="blue" 名称={r.名} 副标题={r.驱动} /> },
        { 键: '驱动', 标题: '驱动', 宽: '100px', 渲染: r => <span>{r.驱动}</span> },
        { 键: '挂载点', 标题: '挂载点', 渲染: r => <button className="mono-nowrap link-mini" title={`点击复制：${r.挂载点}`}
          style={{ border: 0, background: 'transparent', padding: 0, textAlign: 'left', cursor: 'pointer', fontFamily: 'var(--font-mono)' }}
          onClick={e => { e.stopPropagation(); void 复制挂载点(r.挂载点) }}>{r.挂载点}</button> },
        { 键: '容器数', 标题: '容器数', 宽: '90px', 渲染: r => <span>{r.容器数}</span> },
        { 键: '时间', 标题: '创建时间', 宽: '160px', 渲染: r => <span>{r.时间}</span> },
        { 键: '操作', 标题: '操作', 宽: '90px', 渲染: r => <操作按钮组 项={[{ 图标名: '删除', 色调: 'red', 标题: '删除', 点击: () => 删除(r) }]} /> },
      ],
      行,
      空文本: '暂无卷',
      空说明: '点击 "新建卷" 按钮创建第一个卷',
      详情: (r) => <详情面板
        标题="数据卷概览"
        副标题={`${行.length} 个匹配数据卷`}
        图标名="数据卷"
        图标色调="blue"
        小卡={[
          { 标签: '驱动', 值: r?.驱动 || 'local' }, { 标签: '容器', 值: String(r?.容器数 ?? 0) },
          { 标签: '创建', 值: r?.时间 || '-' }, { 标签: '名称', 值: r?.名 || '-' },
        ]}
        关联={{ 标题: '使用关系', 计数: r.容器数, 项: (r.关联 as { name: string; state: string; target: string }[]).map((x: { name: string; state: string; target: string }) => ({ 名称: x.name, 说明: x.state + ' · ' + (x.target || '') })) }}
      />,
    }} />
  </>
}

export function 网络页() {
  const [实时, 设实时] = useState<网络[] | null>(null)
  const [新建中, 设新建中] = useState(false)
  const [提交中, 设提交中] = useState(false)
  const [编辑网络, 设编辑网络] = useState<{ 名: string; 子网: string; 网关: string; 系统?: boolean } | null>(null)
  const { 错误, 消息, 执行 } = 用操作()

  const 刷新 = () => api.网络列表().then(设实时).catch(e => 执行('load', () => Promise.reject(e)))
  useEffect(() => { 刷新() }, [])

  const 系统名 = ['bridge', 'host', 'none']
  const 行 = (实时 ?? []).length > 0
    ? 实时!.map(n => {
        const ipam = n.IPAM?.Config?.[0]
        return {
          名: n.Name, 类型: n.Driver, 系统: 系统名.includes(n.Name),
          子网: ipam?.Subnet || '-', 网关: ipam?.Gateway || '-',
          容器数: Object.keys(n.Containers ?? {}).length,
          容器键: Object.keys(n.Containers ?? {}),
          副: `${n.Driver} · ${ipam?.Subnet || 'no subnet'}`,
        }
      })
    : 网络数据

  const 自定义 = 行.filter(r => !r.系统).length
  const 连接数 = 行.reduce((a, r) => a + r.容器数, 0)
  const 桥接 = 行.filter(r => r.类型 === 'bridge').length

  function 删除(r: { 名: string; 系统?: boolean }) {
    if (r.系统) { void 执行('del', () => Promise.reject(new Error('系统网络不能删除'))); return }
    if (!window.confirm(`确定删除网络「${r.名}」吗?连接到它的容器会断开,此操作不可撤销。`)) return
    void 执行('del', async () => { await api.删除网络(r.名); await 刷新() }, `网络「${r.名}」已删除`)
  }

  async function 批量删网(列表: { 名: string; 系统?: boolean }[]) {
    const 可删 = 列表.filter(r => !r.系统)
    const 跳过 = 列表.length - 可删.length
    if (!可删.length) { void 执行('bulk', () => Promise.reject(new Error('选中的都是系统网络,不能删除'))); return }
    if (!window.confirm(`确定删除 ${可删.length} 个网络吗?${跳过 ? `(${跳过} 个系统网络会被跳过)` : ''}`)) return
    await 执行('bulk', async () => {
      const 失败: string[] = []
      for (const it of 可删) {
        try { await api.删除网络(it.名) } catch (e) { 失败.push(it.名 + ': ' + (e as Error).message) }
      }
      await 刷新()
      if (失败.length) throw new Error('部分删除失败: ' + 失败.join(';'))
    }, '选中的网络已删除')
  }

  return <>
    <提示条 错误={错误} 消息={消息} />
    {新建中 && <表单弹窗 标题="新建网络" 提交文案="创建" 提交中={提交中}
      字段={[{ 键: 'name', 标签: '网络名称', 占位: '例如 my-net', 必填: true },
        { 键: 'subnet', 标签: '子网', 占位: '例如 172.30.0.0/16', 提示: '留空则由 Docker 自动分配' },
        { 键: 'gateway', 标签: '网关', 占位: '例如 172.30.0.1' }]}
      on取消={() => 设新建中(false)}
      on提交={async 值 => {
        设提交中(true)
        const 成功 = await 执行('create', async () => {
          await api.创建网络({ name: 值.name.trim(), subnet: 值.subnet.trim(), gateway: 值.gateway.trim() })
          await 刷新()
        }, '网络已创建')
        设提交中(false)
        if (成功) 设新建中(false)
      }} />}
    {编辑网络 && <表单弹窗 标题={`编辑网络 · ${编辑网络.名}`} 提交文案="保存并重建" 提交中={提交中}
      字段={[
        { 键: 'subnet', 标签: '子网', 默认: 编辑网络.子网 === '-' ? '' : 编辑网络.子网, 占位: '例如 172.30.0.0/16' },
        { 键: 'gateway', 标签: '网关', 默认: 编辑网络.网关 === '-' ? '' : 编辑网络.网关, 占位: '例如 172.30.0.1' },
      ]}
      on取消={() => 设编辑网络(null)}
      on提交={async 值 => {
        设提交中(true)
        const 成功 = await 执行('edit', async () => {
          await api.更新网络(编辑网络.名, { subnet: 值.subnet.trim(), gateway: 值.gateway.trim() })
          await 刷新()
        }, '网络已更新')
        设提交中(false)
        if (成功) 设编辑网络(null)
      }} />}
    <资源页 配置={{
    统计: [
      { 图标名: '网络', 值: 行.length, 标签: '网络总数', 提示: `${行.length} 个匹配`, 色调: 'blue' },
      { 图标名: '设置', 值: 自定义, 标签: '自定义', 提示: '非系统网络', 色调: 'green' },
      { 图标名: '容器', 值: 连接数, 标签: '连接数', 提示: '容器挂载', 色调: 'blue' },
      { 图标名: '上传', 值: 桥接, 标签: 'bridge', 提示: '桥接网络', 色调: 'gray' },
    ],
    单行工具栏: true,
    搜索占位: '搜索网络名称...',
    排序: '默认排序',
    排序选项: ['默认排序', '按名称', '按类型', '按子网', '按容器数'],
    on刷新: 刷新,
    分组: [{ 项: [{ 标签: '全部' }, { 标签: '已使用' }, { 标签: '未使用' }] }],
    可多选: true,
    批量操作: [{ 标签: '批量删除', 图标: '删除', 危险: true, 执行: (行s) => void 批量删网(行s) }],
    主按钮: { 标签: '新建网络', 图标: '加号', 点击: () => 设新建中(true) },
    列: [
      { 键: '名', 标题: '名称', 排序: true, 宽: '240px', 渲染: r => <名称单元格 图标名="网络" 色调="blue" 名称={r.名} 副标题={r.副} 标签={r.系统 ? '系统' : undefined} 标签色="orange" /> },
      { 键: '类型', 标题: '类型', 排序: true, 宽: '110px', 渲染: r => <span>{r.类型}</span> },
      { 键: '子网', 标题: '子网', 排序: true, 宽: '140px', 渲染: r => <span>{r.子网}</span> },
      { 键: '网关', 标题: '网关', 排序: true, 宽: '130px', 渲染: r => <span>{r.网关}</span> },
      { 键: '容器数', 标题: '容器数', 宽: '90px', 排序: true, 渲染: r => <span>{r.容器数} 个</span> },
      { 键: '操作', 标题: '操作', 渲染: r => r.系统
        ? <span>-</span>
        : <操作按钮组 项={[{ 图标名: '删除', 色调: 'red', 标题: '删除', 点击: () => 删除(r) }]} /> },
    ],
    行,
    详情: (r) => <详情面板
      标题={r.名}
      副标题={r.类型}
      图标名="网络"
      图标色调="blue"
      按钮={[
        { 标签: '编辑', 图标名: '编辑', 样式: 'blue', 点击: () => 设编辑网络(r) },
        { 标签: '删除', 图标名: '删除', 样式: 'danger', 点击: () => 删除(r) },
      ]}
      小卡={[
        { 标签: '驱动', 值: r.类型 }, { 标签: '容器', 值: String(r.容器数) },
        { 标签: '类型', 值: r.系统 ? '系统' : '自定义' }, { 标签: 'IPv6', 值: '-' },
      ]}
      信息卡={[{ 标题: '地址 / 网关', 行: [
        { 键: 'SUBNET', 值: r.子网 }, { 键: 'GATEWAY', 值: r.网关 }, { 键: 'SCOPE', 值: 'local' },
      ] }]}
      关联={{ 标题: '连接关系', 计数: r.容器数, 项: ((r.容器键 as string[]) ?? []).map(k => ({ 名称: String(k).slice(0, 12), 说明: '已连接' })) }}
    />,
  }} />
  </>
}