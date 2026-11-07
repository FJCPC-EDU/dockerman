import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 镜像 as 镜像类型, 拉取进度 } from '../types'
import { 卡片, 按钮, 空状态, 错误提示, 成功提示, 加载中, 镜像标签, 格式化时间, 格式化大小 } from '../components'

export function 镜像页() {
  const [列表, 设列表] = useState<镜像类型[] | null>(null)
  const [错误, 设错误] = useState('')
  const [消息, 设消息] = useState('')
  const [名称, 设名称] = useState('mawjgit/heart-rate-share:latest')
  const [进度, 设进度] = useState<string[]>([])
  const [拉取中, 设拉取中] = useState(false)
  const [仓库, 设仓库] = useState('')
  const [标签, 设标签] = useState('latest')
  const [打标签目标, 设打标签目标] = useState<string | null>(null)

  const 刷新 = () => api.镜像列表().then(设列表).catch(e => 设错误(e.message))
  useEffect(() => { 刷新() }, [])

  async function 拉取() {
    if (!名称.trim()) { 设错误('请填写镜像名称'); return }
    设拉取中(true); 设进度([]); 设错误(''); 设消息('')
    try {
      await api.拉取镜像(名称.trim(), (p: 拉取进度) => {
        设进度(prev => [...prev, [p.status, p.progress].filter(Boolean).join(' · ')])
      })
      设消息(`镜像「${名称.trim()}」拉取完成`)
      await 刷新()
    } catch (e) { 设错误((e as Error).message) } finally { 设拉取中(false) }
  }

  async function 删除(i: 镜像类型) {
    if (!window.confirm(`确定删除镜像「${镜像标签(i)}」吗?此操作不可撤销。`)) return
    设错误('')
    try { await api.删除镜像(i.Id, true); 设消息('镜像已删除'); await 刷新() }
    catch (e) { 设错误((e as Error).message) }
  }

  async function 提交标签(id: string) {
    if (!仓库.trim()) { 设错误('请填写仓库名'); return }
    try {
      await api.打标签(id, 仓库.trim(), 标签.trim() || 'latest')
      设消息('标签已添加'); 设打标签目标(null); 设仓库(''); 设标签('latest'); await 刷新()
    } catch (e) { 设错误((e as Error).message) }
  }

  async function 看详情(i: 镜像类型) {
    try { window.alert(JSON.stringify(await api.镜像详情(i.Id), null, 2)) }
    catch (e) { 设错误((e as Error).message) }
  }

  return <>
    {错误 && <错误提示 文本={错误} />}
    {消息 && <成功提示 文本={消息} />}
    <卡片 标题="拉取镜像">
      <div className="form-row">
        <input className="input" value={名称} onChange={e => 设名称(e.target.value)} placeholder="例如 mawjgit/heart-rate-share:latest" />
        <按钮 类型="主要" 禁用={拉取中} onClick={拉取}>{拉取中 ? '拉取中…' : '拉取'}</按钮>
      </div>
      {进度.length > 0 && <div className="progress-log">{进度.map((p, n) => <div key={n}>{p}</div>)}</div>}
    </卡片>
    <卡片 标题="本地镜像" 右侧={<按钮 onClick={刷新}>刷新</按钮>}>
      {!列表 ? <加载中 /> : 列表.length === 0 ? <空状态 文本="暂无镜像" /> : (
        <div className="table-wrap"><table className="table"><thead><tr>
          <th>标签</th><th>镜像 ID</th><th>大小</th><th>创建时间</th><th>被容器使用</th><th>操作</th>
        </tr></thead><tbody>
          {列表.map(i => <tr key={i.Id}>
            <td><button className="link" onClick={() => 看详情(i)}>{镜像标签(i)}</button></td>
            <td className="mono">{i.Id.replace('sha256:', '').slice(0, 16)}</td>
            <td>{格式化大小(i.Size)}</td>
            <td>{格式化时间(i.Created)}</td>
            <td>{i.Containers}</td>
            <td><div className="actions">
              <按钮 类型="幽灵" onClick={() => 设打标签目标(打标签目标 === i.Id ? null : i.Id)}>打标签</按钮>
              <按钮 类型="危险" onClick={() => 删除(i)}>删除</按钮>
            </div></td>
          </tr>)}
        </tbody></table></div>
      )}
    </卡片>
    {打标签目标 && <卡片 标题="添加标签" 右侧={<按钮 类型="幽灵" onClick={() => 设打标签目标(null)}>取消</按钮>}>
      <div className="form-row">
        <input className="input" value={仓库} onChange={e => 设仓库(e.target.value)} placeholder="仓库名,例如 myregistry/heart" />
        <input className="input input-sm" value={标签} onChange={e => 设标签(e.target.value)} placeholder="标签" />
        <按钮 类型="主要" onClick={() => 提交标签(打标签目标)}>确定</按钮>
      </div>
    </卡片>}
  </>
}
