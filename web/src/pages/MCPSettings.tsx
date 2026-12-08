import { useEffect, useState } from 'react'
import { api } from '../api'
import { notify } from '../lib'

const tools = [
  ['dockerman_status','版本、提交、Docker 健康与自更新状态'],['dockerman_list_containers','容器列表与筛选'],['dockerman_container_detail','容器详情、挂载、网络与端口'],['dockerman_container_logs','读取容器日志'],['dockerman_container_stats','容器资源统计'],['dockerman_container_exec','容器内执行命令'],['dockerman_container_action','启动、停止、重启容器'],['dockerman_list_images','镜像列表与使用状态'],['dockerman_image_updates','查询更新结果'],['dockerman_scan_images','立即扫描镜像更新'],['dockerman_pull_image','拉取镜像并返回任务结果'],['dockerman_list_compose_projects','Compose 项目列表'],['dockerman_create_compose_project','新建 Compose 项目'],['dockerman_deploy_compose','更新部署项目'],['dockerman_compose_action','up/down/restart/pull/logs/config/clean/delete'],['dockerman_get_run','查询任务状态与日志'],['dockerman_check_self_update','检查 DockerMan 更新'],['dockerman_apply_self_update','执行 DockerMan 自更新'],
]
export default function MCPSettings() {
  const [enabled,setEnabled]=useState(false); const [busy,setBusy]=useState(false)
  useEffect(()=>{ void api.get<{enabled:boolean}>('/api/mcp/settings').then(x=>setEnabled(x.enabled)).catch(e=>notify(e.message,'error')) },[])
  async function toggle(next:boolean){setBusy(true);try{const r=await api.put<{enabled:boolean}>('/api/mcp/settings',{enabled:next});setEnabled(r.enabled);notify(`MCP 已${r.enabled?'启用':'停用'}`,'success')}catch(e){notify(e instanceof Error?e.message:'保存失败','error')}finally{setBusy(false)}}
  return <div className="page-body"><div className="page-head"><div><h1>MCP 设置</h1><p className="text-muted">管理本机 stdio MCP 服务状态，并查看注册工具目录。</p></div></div><section className="card-section"><label className="check-row"><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>void toggle(e.target.checked)}/>启用 DockerMan MCP</label><p className="text-muted small">关闭后，MCP 端点停止接受新工具调用；现存连接在下次请求时检查状态。</p></section><section className="card-section"><h2>工具清单</h2><div className="table-scroll"><table className="table"><thead><tr><th>工具</th><th>说明</th></tr></thead><tbody>{tools.map(([n,d])=><tr key={n}><td className="mono">{n}</td><td>{d}</td></tr>)}</tbody></table></div></section></div>
}
