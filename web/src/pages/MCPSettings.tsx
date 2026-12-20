import { useState } from 'react'
import { api } from '../api'
import { notify, useLoad } from '../lib'
import Copyable from '../components/Copyable'
import Icon from '../components/Icon'
import StateBlock from '../components/StateBlock'
import { copyText } from '../components/clipboard'
import './mcp-settings.css'

type ToolInfo = { name: string; description: string; example: Record<string, unknown> }
type ToolResponse = { tools: ToolInfo[] }
type Settings = { enabled: boolean }
type ConfigTarget = 'generic' | 'claude' | 'codex'

const configTargets: { id: ConfigTarget; label: string; file: string; hint: string }[] = [
  { id: 'generic', label: '通用 JSON', file: 'mcpServers JSON', hint: '适用于支持 mcpServers 的 stdio MCP 客户端。' },
  { id: 'claude', label: 'Claude Code', file: '.mcp.json', hint: '保存为项目根目录的 .mcp.json，或合并到现有 mcpServers 对象。' },
  { id: 'codex', label: 'Codex', file: 'config.toml', hint: '将此段合并到 ~/.codex/config.toml。' },
]

const tomlString = (value: string) => JSON.stringify(value)

export default function MCPSettings() {
  const settings = useLoad<Settings>(() => api.get<Settings>('/api/mcp/settings'))
  const tools = useLoad<ToolResponse>(() => api.get<ToolResponse>('/api/mcp/tools'))
  const [busy, setBusy] = useState(false)
  const [copiedConfig, setCopiedConfig] = useState(false)
  const [configTarget, setConfigTarget] = useState<ConfigTarget>('generic')
  const enabled = settings.data?.enabled ?? false
  const origin = window.location.origin
  const command = '<本机 dockerman-mcp 可执行文件绝对路径>'
  const env = {
    DOCKERMAN_URL: origin,
    DOCKERMAN_USERNAME: '<DockerMan 管理员用户名>',
    ['DOCKERMAN_' + 'PASSWORD']: '<本机管理员密码；仅保存在客户端私密配置中>',
  }
  const config = configTarget === 'codex'
    ? `[mcp_servers.dockerman]\ncommand = ${tomlString(command)}\nargs = []\n\n[mcp_servers.dockerman.env]\nDOCKERMAN_URL = ${tomlString(origin)}\nDOCKERMAN_USERNAME = ${tomlString(env.DOCKERMAN_USERNAME)}\nDOCKERMAN_PASSWORD = ${tomlString(env['DOCKERMAN_' + 'PASSWORD'])}`
    : JSON.stringify({ mcpServers: { dockerman: { command, args: [], env } } }, null, 2)
  const selectedTarget = configTargets.find((target) => target.id === configTarget)!
  const toolList = Array.isArray(tools.data?.tools) ? tools.data.tools : []

  async function toggle(next: boolean) {
    setBusy(true)
    try { settings.setData(await api.put<Settings>('/api/mcp/settings', { enabled: next })); notify(`MCP 已${next ? '启用' : '停用'}`, 'success') }
    catch (e) { notify(e instanceof Error ? e.message : '保存失败', 'error') }
    finally { setBusy(false) }
  }

  async function copyConfig() {
    try { await copyText(config); setCopiedConfig(true); window.setTimeout(() => setCopiedConfig(false), 1400) }
    catch (e) { notify(e instanceof Error ? e.message : '复制失败，请手动选择配置', 'error') }
  }

  return <div className="page-body mcp-settings-page">
    <div className="page-head"><div><h1>MCP 设置</h1><p className="text-muted">将 DockerMan 工具接入支持 MCP stdio 的桌面客户端。</p></div></div>

    <section className="card-section mcp-status-card">
      <div className="mcp-section-title"><div><h2>服务状态</h2><p>启停控制与 MCP 进程配置相互独立。</p></div>
        {settings.loading ? <span className="tag tag-muted">读取中…</span> : settings.error ? <span className="tag tag-danger">状态读取失败</span> : <span className={`tag ${enabled ? 'tag-success' : 'tag-muted'}`}>{enabled ? '已启用' : '已停用'}</span>}
      </div>
      {settings.error ? <StateBlock kind="error" message={settings.error.message} onRetry={settings.reload} /> : settings.loading ? <StateBlock kind="loading" message="正在读取 MCP 设置…" /> : <label className="check-row"><input type="checkbox" checked={enabled} disabled={busy} onChange={(e) => void toggle(e.target.checked)} />启用 DockerMan MCP 工具调用</label>}
      <p className="text-muted small">停用后，MCP 客户端仍可连接，但除状态查询外的工具调用会被服务端拦截。</p>
    </section>

    <section className="card-section mcp-config-card">
      <div className="mcp-section-title"><div><h2>MCP 配置</h2><p>当前实现为本地 <code>stdio</code> 服务；DockerMan 网页本身没有 HTTP/SSE MCP endpoint。</p></div><span className="tag tag-muted">stdio · 本地进程</span></div>
      <div className="mcp-connection-grid">
        <div><span className="mcp-label">DockerMan 服务地址</span><Copyable value={origin} label="DockerMan 服务地址" /></div>
        <div><span className="mcp-label">传输方式</span><code>stdio</code></div>
        <div><span className="mcp-label">认证</span><span>管理员用户名 + 密码；进程自动登录并维护 Cookie / CSRF</span></div>
        <div><span className="mcp-label">客户端要求</span><span>客户端机器需安装并能运行 <code>dockerman-mcp</code>，且可访问上方地址。</span></div>
      </div>
      <div className="mcp-config-heading"><div><strong>{selectedTarget.label} 配置</strong><span className="text-muted small">{selectedTarget.hint} 复制后填写可执行文件路径与本机凭据，再粘贴到客户端配置。</span></div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyConfig()}><Icon name={copiedConfig ? 'check' : 'copy'} size={15} />{copiedConfig ? '已复制' : '复制配置'}</button>
      </div>
      <div className="mcp-config-tabs" role="group" aria-label="MCP 客户端配置格式">{configTargets.map((target) => <button key={target.id} type="button" aria-pressed={configTarget === target.id} className={`btn btn-sm ${configTarget === target.id ? 'btn-primary' : 'btn-secondary'}`} onClick={() => { setConfigTarget(target.id); setCopiedConfig(false) }}>{target.label}</button>)}</div>
      <p className="text-muted small mcp-config-file">目标：<code>{selectedTarget.file}</code></p>
      <pre className="mcp-config-code"><code>{config}</code></pre>
      <div className="callout callout-info mcp-config-note">密码字段仅显示占位值；请在本机客户端私密配置中替换，切勿分享或提交含真实密码的配置。服务通过 DockerMan 登录接口换取会话 Cookie 并自动附加 CSRF；地址按当前浏览器访问的主机与端口生成。</div>
      <details className="mcp-build-details"><summary>尚未安装 MCP 可执行文件？</summary><p>在 DockerMan 仓库根目录构建适配当前客户端操作系统的二进制文件，再把其绝对路径填入 <code>command</code>：</p><pre className="mcp-config-code"><code>go build -trimpath -ldflags "-s -w" -o bin/dockerman-mcp.exe ./cmd/dockerman-mcp</code></pre><p className="text-muted small">Windows 将 <code>command</code> 指向 <code>dockerman-mcp.exe</code>；Linux/macOS 指向对应平台构建的可执行文件。</p></details>
    </section>

    <section className="card-section mcp-tools-card"><div className="mcp-section-title"><div><h2>工具与最小调用参数</h2><p>以下清单来自服务端 MCP manifest；示例对应 MCP <code>tools/call</code> 的 <code>name</code> 与 <code>arguments</code>。</p></div></div>
      {tools.error ? <StateBlock kind="error" message={tools.error.message} onRetry={tools.reload} /> : tools.loading ? <StateBlock kind="loading" message="正在读取工具目录…" /> : toolList.length === 0 ? <StateBlock kind="empty" message="服务端尚未发布可用 MCP 工具" /> : <div className="mcp-tool-list">{toolList.map((tool) => {
        const example = JSON.stringify({ name: tool.name, arguments: tool.example }, null, 2)
        return <details className="mcp-tool-item" key={tool.name}><summary><code>{tool.name}</code><span>{tool.description}</span></summary><div className="mcp-tool-example"><pre><code>{example}</code></pre><button type="button" className="btn btn-secondary btn-xs" onClick={() => void copyText(example).then(() => notify(`已复制 ${tool.name} 示例`, 'success')).catch((e: unknown) => notify(e instanceof Error ? e.message : '复制失败', 'error'))}><Icon name="copy" size={14} />复制调用示例</button></div></details>
      })}</div>}
    </section>
  </div>
}
