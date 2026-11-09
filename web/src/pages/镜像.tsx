import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { 镜像, 拉取进度 } from '../types'
import { 资源页 } from '../资源页'
import { 名称单元格, 状态文字, 操作按钮组, 详情面板, 用操作, 提示条, 统计行 } from '../ui'
import { 图标 } from '../icons'

// 把 repo:tag 拆开(registry 可能带端口,必须按最后一个冒号切)
function 拆标签(full: string): { 仓库: string; 标签: string } {
  const i = full.lastIndexOf(':')
  if (i > full.lastIndexOf('/')) return { 仓库: full.slice(0, i), 标签: full.slice(i + 1) }
  return { 仓库: full, 标签: 'latest' }
}

type 行 = {
  id: string
  名: string
  标签: string
  全部标签: string[]
  可更新标签: string[]
  可更新: boolean
  短ID: string
  状态: string
  大小: string
  时间: string
  完整ID: string
}

function 格式化(b: number): string {
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`
  return `${(b / 1024 ** 3).toFixed(2)} GB`
}

export function 镜像页() {
  const [实时, 设实时] = useState<镜像[] | null>(null)
  const [选中, 设选中] = useState(0)
  const { 错误, 消息, 执行, 设消息, 设错误 } = 用操作()

  const [更新表, 设更新表] = useState<Record<string, boolean>>({})
  const [检测中, 设检测中] = useState(false)
  const [检测报告, 设检测报告] = useState<{ checked: number; skipped: number; 失败: number; elapsed: string } | null>(null)

  const [拉取弹窗, 设拉取弹窗] = useState(false)
  const [镜像名, 设镜像名] = useState('mawjgit/heart-rate-share:latest')
  const [进度, 设进度] = useState<string[]>([])
  const [拉取中, 设拉取中] = useState(false)

  const [标签弹窗, 设标签弹窗] = useState(false)
  const [仓库, 设仓库] = useState('')
  const [标签值, 设标签值] = useState('latest')

  const [更新目标, 设更新目标] = useState<行 | null>(null)
  const [历史目标, 设历史目标] = useState<行 | null>(null)
  const [历史层, 设历史层] = useState<{ Id: string; Created: number; CreatedBy: string; Size: number; Comment: string }[]>([])
  const [导入中, 设导入中] = useState(false)
  const [删标签目标, 设删标签目标] = useState<行 | null>(null)
  const [视图, 设视图] = useState<'镜像列表' | '构建缓存'>('镜像列表')
  const [缓存, 设缓存] = useState<{ ID: string; Type: string; Description: string; Size: number; InUse: boolean; Shared: boolean; UsageCount: number; CreatedAt: string; LastUsedAt: string }[]>([])
  const [缓存统计, 设缓存统计] = useState({ totalSize: 0, count: 0, activeCount: 0 })
  const [缓存载入, 设缓存载入] = useState(false)
  const 文件输入 = useRef<HTMLInputElement>(null)

  const 刷新 = () => api.镜像列表().then(设实时).catch(e => 执行('load', () => Promise.reject(e)))
  useEffect(() => {
    刷新()
    // 载入上次检测结果(定时任务或手动检测都会落盘),进页面即可看到,无需重新扫描
    api.镜像更新结果().then(r => {
      if (r.updates && Object.keys(r.updates).length) {
        设更新表(r.updates)
        if (r.checkedAt) 设检测报告({
          checked: Object.keys(r.updates).length, skipped: 0, 失败: 0,
          elapsed: '上次检测 ' + new Date(r.checkedAt).toLocaleString('zh-CN', { hour12: false }),
        })
      }
    }).catch(() => {})
  }, [])

  const 行: 行[] = (实时 ?? []).map(i => {
    const tags = (i.RepoTags ?? []).filter(t => t && t !== '<none>:<none>')
    const 首个 = tags[0] ? 拆标签(tags[0]) : { 仓库: '<none>', 标签: '' }
    const 可更新标签 = tags.filter(t => 更新表[t])
    return {
      id: i.Id,
      名: 首个.仓库,
      标签: 首个.标签,
      全部标签: tags,
      可更新标签,
      可更新: 可更新标签.length > 0,
      短ID: i.Id.replace('sha256:', '').slice(0, 12),
      完整ID: i.Id,
      状态: i.Containers > 0 ? '使用中' : '未使用',
      大小: 格式化(i.Size),
      时间: new Date(i.Created * 1000).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-'),
    }
  })

  const 使用中 = 行.filter(r => r.状态 === '使用中').length
  const 可更新数 = 行.filter(r => r.可更新).length
  const 总占用 = (实时 ?? []).reduce((a, i) => a + i.Size, 0)

  /** 检测更新:只读查询远端 digest,不改动任何镜像 */
  async function 检测更新() {
    设检测中(true)
    设消息('')
    try {
      const r = await api.检查镜像更新()
      设更新表(r.updates ?? {})
      设检测报告({ checked: r.checked, skipped: r.skipped, 失败: r.failures?.length ?? 0, elapsed: r.elapsed })
      const 数 = Object.values(r.updates ?? {}).filter(Boolean).length
      if (r.checked === 0 && (r.failures?.length ?? 0) > 0) {
        设消息(`检测完成,但全部 ${r.failures.length} 个镜像无法核验(通常是网络到不了镜像仓库)`)
      } else {
        设消息(`检测完成:核验 ${r.checked} 个,${数} 个可更新${r.failures?.length ? `,${r.failures.length} 个无法核验` : ''},耗时 ${r.elapsed}`)
      }
    } catch (e) {
      设消息('')
      设错误((e as Error).message)
    } finally {
      设检测中(false)
    }
  }

  /** 执行更新:本质是重新拉取该 tag,拿到新 digest */
  async function 执行更新(repoTag: string) {
    设镜像名(repoTag)
    设进度([])
    设拉取弹窗(true)
    设拉取中(true)
    try {
      await api.拉取镜像(repoTag, (p: 拉取进度) => {
        设进度(prev => {
          const 行文本 = p.status + (p.id ? ` ${p.id}` : '') + (p.progress ? ` ${p.progress}` : '')
          return prev[prev.length - 1] === 行文本 ? prev : [...prev.slice(-200), 行文本]
        })
      })
      设进度(prev => [...prev, '✓ 更新完成'])
      设更新表(prev => ({ ...prev, [repoTag]: false }))
      void api.清除镜像更新标记(repoTag).catch(() => {})
      设消息(`「${repoTag}」已更新到最新`)
      await 刷新()
    } catch (e) {
      设进度(prev => [...prev, '✗ 更新失败: ' + (e as Error).message])
      设错误((e as Error).message)
    } finally {
      设拉取中(false)
    }
  }

  function 点更新(r: 行) {
    if (!r.可更新) {
      设错误('请先点「检测更新」确认有新版本')
      return
    }
    if (r.可更新标签.length === 1) {
      void 执行更新(r.可更新标签[0])
      return
    }
    设更新目标(r)   // 多个 tag 都有更新,让用户选
  }

  async function 拉取() {
    if (!镜像名.trim()) return
    设拉取中(true); 设进度([])
    try {
      await api.拉取镜像(镜像名.trim(), (p: 拉取进度) => {
        设进度(prev => {
          const 行文本 = p.status + (p.id ? ` ${p.id}` : '') + (p.progress ? ` ${p.progress}` : '')
          return prev[prev.length - 1] === 行文本 ? prev : [...prev.slice(-200), 行文本]
        })
      })
      设进度(prev => [...prev, '✓ 拉取完成'])
      await 刷新()
    } catch (e) {
      设进度(prev => [...prev, '✗ ' + (e as Error).message])
    } finally { 设拉取中(false) }
  }

  async function 查看详情(目标: 行) {
    try {
      const 详情 = await api.镜像详情(目标.完整ID)
      window.alert(JSON.stringify(详情, null, 2).slice(0, 4000))
    } catch (e) { void 执行('detail', () => Promise.reject(e)) }
  }

  async function 删除(r: 行) {
    if (!window.confirm(`确定删除镜像「${r.名}:${r.标签 || 'none'}」吗?`)) return
    await 执行('del', async () => { await api.删除镜像(r.完整ID, true); await 刷新() }, '镜像已删除')
  }

  async function 提交标签(r: 行) {
    if (!仓库.trim()) return
    await 执行('tag', async () => {
      await api.打标签(r.完整ID, 仓库.trim(), 标签值.trim() || 'latest')
      设标签弹窗(false)
      await 刷新()
    }, '标签已添加')
  }

  async function 加载缓存() {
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

  async function 删标签(tag: string) {
    if (!window.confirm('确定删除标签「' + tag + '」吗?镜像层会保留。')) return
    await 执行('untag', async () => {
      await api.删除镜像标签(tag)
      设删标签目标(null)
      await 刷新()
    }, '标签已删除')
  }

  async function 运行容器(r: 行) {
    const 镜像 = r.全部标签[0] || `${r.名}:${r.标签 || 'latest'}`
    const 名称 = window.prompt('容器名称(留空由 Docker 自动生成):', r.名.split('/').pop() || '')
    if (名称 === null) return
    await 执行('run', async () => {
      const res = await api.创建容器({ name: 名称.trim() || undefined, image: 镜像, restart: 'unless-stopped' })
      await api.容器操作(res.id, 'start')
      设消息(`已从「${镜像}」创建并启动容器`)
    })
  }

  async function 打开历史(r: 行) {
    设历史目标(r); 设历史层([])
    try { 设历史层(await api.镜像历史(r.完整ID)) }
    catch (e) { 设错误((e as Error).message) }
  }

  async function 导入(f: File) {
    设导入中(true)
    try {
      const res = await api.导入镜像(f)
      设消息(res.message + (res.output ? ': ' + res.output.slice(0, 120) : ''))
      await 刷新()
    } catch (e) { 设错误((e as Error).message) }
    finally { 设导入中(false) }
  }

  async function 应用全部更新() {
    if (!window.confirm('确定拉取所有可更新的镜像吗?')) return
    await 执行('apply', async () => {
      const r = await api.应用全部镜像更新()
      const 失败 = Object.entries(r.results).filter(([, v]) => v.startsWith('失败'))
      设消息(r.message + (失败.length ? ';失败: ' + 失败.map(([k]) => k).join(', ') : ''))
      await 刷新()
      const 新结果 = await api.镜像更新结果()
      设更新表(新结果.updates || {})
    })
  }

  async function 批量删除(行s: 行[]) {
    const ids = 行s.map(x => x.完整ID).filter(Boolean)
    if (!ids.length) return
    if (!window.confirm(`确定删除选中的 ${ids.length} 个镜像吗?`)) return
    await 执行('bulkdel', async () => {
      const r = await api.批量删除镜像(ids, true)
      if (r.failed?.length) 设错误('部分失败: ' + r.failed.join(';'))
      else 设消息(`已删除 ${r.ok} 个镜像`)
      await 刷新()
    })
  }

  return <>
    <提示条 错误={错误} 消息={消息} />

    {历史目标 && <div className="modal-mask" onClick={() => 设历史目标(null)}>
      <div className="modal" style={{ width: 'min(760px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="构建历史">
        <div className="modal-head">
          <h3 className="modal-title">构建历史 · {历史目标.名}</h3>
          <button className="icon-btn" onClick={() => 设历史目标(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          {历史层.length === 0 && <div className="palette-empty">暂无历史层或读取中…</div>}
          {[...历史层].reverse().map((l, i) => <div className="history-row" key={i}>
            <span className="mono-nowrap" style={{ fontSize: '.7rem', color: 'var(--ink-4)', minWidth: 90 }}>
              {l.Id === '<missing>' ? '<missing>' : l.Id.replace('sha256:', '').slice(0, 12)}
            </span>
            <span style={{ flex: 1, fontSize: '.74rem', fontFamily: 'var(--font-mono)' }} title={l.CreatedBy}>
              {(l.CreatedBy || '-').slice(0, 110)}
            </span>
            <span style={{ fontSize: '.7rem', color: 'var(--ink-4)' }}>{格式化(l.Size)}</span>
          </div>)}
        </div>
        <div className="modal-foot"><button className="btn btn-primary" onClick={() => 设历史目标(null)}>关闭</button></div>
      </div>
    </div>}

    {删标签目标 && <div className="modal-mask" onClick={() => 设删标签目标(null)}>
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

    {更新目标 && <div className="modal-mask" onClick={() => 设更新目标(null)}>
      <div className="modal" style={{ width: 'min(460px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="选择要更新的标签">
        <div className="modal-head">
          <h3 className="modal-title">选择要更新的标签</h3>
          <button className="icon-btn" onClick={() => 设更新目标(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <div className="setting-hint" style={{ marginBottom: 8 }}>这个镜像有多个标签存在新版本,选中一个进行更新:</div>
          {更新目标.可更新标签.map(t => <button key={t} className="palette-item" style={{ width: '100%' }}
            onClick={() => { 设更新目标(null); void 执行更新(t) }}>
            <span className="chip chip-orange">可更新</span>
            <span className="palette-title">{t}</span>
            <图标 名="右箭头" 尺寸={13} />
          </button>)}
        </div>
        <div className="modal-foot"><button className="btn" onClick={() => 设更新目标(null)}>取消</button></div>
      </div>
    </div>}

    {拉取弹窗 && <div className="toolbar" style={{ marginBottom: 10 }}>
      <div className="toolbar-row">
        <input className="input" style={{ flex: 1 }} value={镜像名} onChange={e => 设镜像名(e.target.value)} placeholder="镜像名,例如 mawjgit/heart-rate-share:latest" />
        <button className="btn" onClick={() => 设拉取弹窗(false)}>关闭</button>
        <button className="btn btn-primary" disabled={拉取中} onClick={拉取}>{拉取中 ? '进行中…' : '开始拉取'}</button>
      </div>
      {进度.length > 0 && <pre className="compose-view" style={{ maxHeight: 160 }}>{进度.join('\n')}</pre>}
    </div>}

    {标签弹窗 && <div className="toolbar" style={{ marginBottom: 10 }}>
      <div className="toolbar-row">
        <input className="input" style={{ flex: 1 }} value={仓库} onChange={e => 设仓库(e.target.value)} placeholder="新仓库名,例如 myregistry/app" />
        <input className="input" style={{ maxWidth: 160 }} value={标签值} onChange={e => 设标签值(e.target.value)} placeholder="标签" />
        <button className="btn" onClick={() => 设标签弹窗(false)}>取消</button>
        <button className="btn btn-primary" onClick={() => void 提交标签(行[选中])}>确定</button>
      </div>
    </div>}

    {视图 === '构建缓存' ? <div className="page">
      <统计行 列数={4} 项={[
        { 图标名: '文件', 值: 缓存统计.count, 标签: '缓存条目', 提示: '构建缓存', 色调: 'blue' },
        { 图标名: '活动', 值: 缓存统计.activeCount, 标签: '使用中', 提示: '被镜像引用', 色调: 'green' },
        { 图标名: '删除', 值: 格式化(缓存统计.totalSize), 标签: '占用空间', 提示: '可回收', 色调: 'orange' },
        { 图标名: '刷新', 值: 缓存.length, 标签: '当前显示', 提示: '实时读取', 色调: 'gray' },
      ]} />
      <div className="toolbar"><div className="toolbar-row">
        <div className="segmented">
          <button className="seg" onClick={() => 设视图('镜像列表')}>镜像列表</button>
          <button className="seg active" onClick={() => void 加载缓存()}>构建缓存</button>
        </div>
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
            <td><span className={`chip ${e.InUse ? 'chip-green' : 'chip-orange'}`}>
              {(e.InUse ? '使用中' : '空闲') + (e.Shared ? '(共享)' : '')}</span></td>
            <td>{e.UsageCount}</td>
            <td>{e.CreatedAt ? new Date(e.CreatedAt).toLocaleString('zh-CN',{hour12:false}) : '-'}</td>
            <td>{e.LastUsedAt ? new Date(e.LastUsedAt).toLocaleString('zh-CN',{hour12:false}) : '-'}</td>
          </tr>)}
        </tbody>
      </table></div>
    </div> :
    <资源页 选中={选中} on选中={设选中} 配置={{
      统计: [
        { 图标名: '镜像', 值: 行.length, 标签: '镜像总数', 提示: `${行.length} 个匹配`, 色调: 'green' },
        { 图标名: '容器', 值: 使用中, 标签: '使用中', 提示: '被容器引用', 色调: 'green' },
        { 图标名: '刷新', 值: 检测报告 ? 可更新数 : 0, 标签: '可更新',
          提示: 检测报告 ? `核验 ${检测报告.checked} · 失败 ${检测报告.失败}` : '尚未检测', 色调: 可更新数 ? 'orange' : 'gray' },
        { 图标名: '数据卷', 值: 格式化(总占用), 标签: '总占用', 提示: '本地镜像', 色调: 'blue' },
      ],
      筛选在第二行: true,
      搜索占位: '搜索镜像名称、标签、ID...',
      排序: '默认排序',
      排序选项: ['默认排序', '按名称', '按状态', '按大小', '按创建时间'],
      on刷新: 刷新,
      分组: [
        { 项: [{ 标签: '镜像列表' }, { 标签: '构建缓存' }], 当前: 视图,
          变更: (v: string) => 设视图(v === '构建缓存' ? '构建缓存' : '镜像列表') },
        { 项: [{ 标签: '全部' }, { 标签: '可更新' }, { 标签: '不可更新' }] },
        { 项: [{ 标签: '全部' }, { 标签: '已使用' }, { 标签: '未使用' }] },
      ],
      可多选: true,
      批量操作: [{ 标签: '批量删除', 图标: '删除', 危险: true, 执行: (行s: 行[]) => void 批量删除(行s) }],
      右侧上: <>
        <input ref={文件输入} type="file" accept=".tar,.tar.gz,.tgz" style={{ display: 'none' }}
          onChange={e => { const f = e.target.files?.[0]; if (f) void 导入(f); e.target.value = '' }} />
        <button className="btn" disabled={导入中} onClick={() => 文件输入.current?.click()} title="从 tar 文件导入镜像">
          <图标 名="文件" 尺寸={14} />{导入中 ? '导入中…' : '导入'}
        </button>
        <button className="btn btn-warn" disabled={检测中} onClick={() => void 检测更新()}>
          <图标 名="刷新" 尺寸={14} />{检测中 ? '检测中…' : '检测更新'}
        </button>
        {可更新数 > 0 && <button className="btn btn-primary" onClick={() => void 应用全部更新()}>
          <图标 名="下载" 尺寸={14} />应用全部更新({可更新数})
        </button>}
      </>,
      主按钮: { 标签: '拉取镜像', 图标: '下载', 点击: () => 设拉取弹窗(true) },
      列: [
        { 键: '名', 标题: '名称', 排序: true, 宽: '270px', 渲染: r => <名称单元格 图标名="镜像" 名称={r.名} 副标题={r.短ID} 标签={r.可更新 ? '可更新' : undefined} 标签色="orange" /> },
        { 键: '状态', 标题: '状态', 排序: true, 宽: '120px', 渲染: r => <状态文字 文本={r.状态} 色调={r.状态 === '使用中' ? 'green' : 'gray'} /> },
        { 键: '更新', 标题: '更新', 排序: true, 宽: '90px', 渲染: r => r.可更新
          ? <span className="status-inline"><span className="dot orange" /><span style={{ color: 'var(--orange-600)', fontWeight: 600 }}>可更新</span></span>
          : <span style={{ color: 'var(--ink-4)' }}>-</span> },
        { 键: '大小', 标题: '大小', 排序: true, 宽: '110px', 渲染: r => <span>{r.大小}</span> },
        { 键: '时间', 标题: '创建时间', 排序: true, 宽: '165px', 渲染: r => <span>{r.时间}</span> },
        { 键: '操作', 标题: '操作', 宽: '160px', 渲染: (r, i) => <操作按钮组 项={[
          ...(r.可更新 ? [{ 图标名: '下载', 色调: 'orange' as const, 标题: '更新', 点击: () => 点更新(r) }] : []),
          { 图标名: '眼睛', 色调: 'blue' as const, 标题: '详情', 点击: () => { 设选中(i); void 查看详情(r) } },
          { 图标名: '下载', 色调: 'green' as const, 标题: '导出', 点击: () => { window.location.href = api.镜像导出地址(r.完整ID) } },
          { 图标名: '时钟', 色调: 'blue' as const, 标题: '构建历史', 点击: () => void 打开历史(r) },
          { 图标名: '标签', 色调: 'green' as const, 标题: '打标签', 点击: () => { 设选中(i); 设标签弹窗(true); 设仓库(r.名.split('/').pop() || ''); 设标签值(r.标签 || 'latest') } },
          { 图标名: '删除', 色调: 'red' as const, 标题: '删除', 点击: () => { 设选中(i); 删除(r) } },
        ]} /> },
      ],
      行,
      空文本: '还没有本地镜像',
      空说明: '点「拉取镜像」从仓库获取,或在应用商店部署后自动出现',
      详情: (r) => <详情面板
        标题={r.名}
        副标题={`${r.标签 || 'latest'} · ${r.短ID}`}
        图标名="镜像"
        按钮={[
          ...(r.可更新 ? [{ 标签: '更新', 图标名: '下载', 样式: 'soft' as const, 点击: () => 点更新(r) }] : []),
          { 标签: '运行', 图标名: '播放', 样式: 'soft' as const, 点击: () => void 运行容器(r) },
          { 标签: '导出', 图标名: '下载', 样式: 'blue' as const, 点击: () => { window.location.href = api.镜像导出地址(r.完整ID) } },
          { 标签: '构建历史', 图标名: '时钟', 样式: 'blue' as const, 点击: () => void 打开历史(r) },
          { 标签: '查看详情', 图标名: '眼睛', 样式: 'blue' as const, 点击: () => void 查看详情(r) },
          { 标签: '标签', 图标名: '标签', 样式: 'blue' as const, 点击: () => { 设仓库(r.名.split('/').pop() || ''); 设标签值(r.标签 || 'latest'); 设标签弹窗(true) } },
          ...(r.全部标签.length ? [{ 标签: '删除标签', 图标名: '删除', 样式: 'blue' as const, 点击: () => 设删标签目标(r) }] : []),
          { 标签: '删除', 图标名: '删除', 样式: 'danger' as const, 点击: () => 删除(r) },
        ]}
        小卡={[
          { 标签: '状态', 值: r.状态 },
          { 标签: '更新', 值: r.可更新 ? `可更新(${r.可更新标签.length} 个标签)` : '-' },
          { 标签: '大小', 值: r.大小 }, { 标签: '创建', 值: r.时间 },
        ]}
        信息卡={[{ 标题: '标签 / ID', 行: [
          { 键: 'TAGS', 值: r.全部标签.join(', ') || 'latest' },
          { 键: 'ID', 值: r.短ID },
        ] }]}
        关联={{ 标题: '关联容器', 计数: r.状态 === '使用中' ? 1 : 0, 项: r.状态 === '使用中' ? [{ 名称: r.名.split('/').pop() || '容器', 说明: `${r.短ID} · created` }] : [] }}
      />,
    }} />
    }
  </>
}