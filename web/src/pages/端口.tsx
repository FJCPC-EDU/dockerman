import { 统计行, 搜索框, 分段 } from '../ui'
import { 图标 } from '../icons'
import { 端口TCP, 端口UDP } from '../data'

function 端口面板({ 协议, 标题, 副标题, 行 }: {
  协议: 'tcp' | 'udp'; 标题: string; 副标题: string; 行: { 端口: string; 来源: string; 状态: string; 服务: string }[]
}) {
  return <section className="port-panel">
    <div className="port-head">
      <span className={`port-chip ${协议}`}>{协议.toUpperCase()}</span>
      <div><div className="port-title">{标题}</div><div className="port-sub">{副标题}</div></div>
      <div className="port-count">{行.length} / {行.length}</div>
    </div>
    <table className="ports">
      <thead><tr><th>端口</th><th>来源</th><th>状态</th><th>服务 / 进程</th><th>备注</th><th>操作</th></tr></thead>
      <tbody>
        {行.map((r, i) => <tr key={i}>
          <td className="port-num">{r.端口}</td>
          <td><span className={`chip ${r.来源 === 'Host' ? 'chip-blue' : 'chip-green'}`}>{r.来源}</span></td>
          <td><span className="status-inline"><span className="dot" />{r.状态}</span></td>
          <td>{r.服务}</td>
          <td><span className="note-placeholder">添加备注...</span></td>
          <td><button className="icon-btn is-blue" title="复制"><图标 名="复制" 尺寸={13} /></button></td>
        </tr>)}
      </tbody>
    </table>
  </section>
}

export function 端口页() {
  // 端口页为双栏布局,搜索与筛选在前端按行过滤

  return <div className="page">
    <统计行 列数={4} 项={[
      { 图标名: '端口', 值: 58, 标签: '端口记录', 提示: 'TCP + UDP', 色调: 'blue' },
      { 图标名: '活动', 值: 58, 标签: '已使用', 提示: '当前占用', 色调: 'blue' },
      { 图标名: '勾选圆', 值: 0, 标签: '可用', 提示: '当前空闲', 色调: 'green' },
      { 图标名: '扳手', 值: '0-65535', 标签: '扫描范围', 提示: '当前范围', 色调: 'orange' },
    ]} />
    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索端口号或范围..." />
        <分段 项={[{ 标签: '全部' }, { 标签: '已使用' }, { 标签: '空闲' }]} />
        <分段 项={[{ 标签: '全部' }, { 标签: 'Host' }, { 标签: 'Container' }]} />
        <div className="spacer" />
        <button className="icon-btn" title="刷新"><图标 名="刷新" 尺寸={15} /></button>
        <button className="btn btn-primary"><图标 名="扳手" 尺寸={14} />范围设置</button>
      </div>
    </div>
    <div className="ports-grid">
      <端口面板 协议="tcp" 标题="TCP 端口" 副标题="传输控制协议" 行={端口TCP} />
      <端口面板 协议="udp" 标题="UDP 端口" 副标题="用户数据报协议" 行={端口UDP} />
    </div>
  </div>
}