import type { PortRow } from '../api'

export interface PortLink {
  key: string
  label: string
  url: string
  hostPort: number
  containerPort: number
}

const WEB_PORTS = [80, 8080, 3000, 5000, 8000, 8888, 9000, 5173, 4173, 3001, 8081]

export function accessHost(): string {
  const host = typeof window !== 'undefined' && window.location.hostname ? window.location.hostname : 'localhost'
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
}

export function normalizePath(path?: string | null): string {
  const value = (path ?? '').trim()
  if (!value || value === '/') return ''
  return value.startsWith('/') ? value : `/${value}`
}

export function accessURL(hostPort: number, path?: string | null): string {
  const scheme = hostPort === 443 ? 'https' : 'http'
  return `${scheme}://${accessHost()}:${hostPort}${normalizePath(path)}`
}

function validPort(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value <= 65535
}

export function containerPortLinks(ports: PortRow[] = []): PortLink[] {
  const seen = new Set<string>()
  const links: PortLink[] = []
  for (const p of ports) {
    if ((p.protocol || '').toLowerCase() !== 'tcp') continue
    if (!validPort(p.host_port) || !validPort(p.container_port)) continue
    const label = `${p.host_port}:${p.container_port}`
    if (seen.has(label)) continue
    seen.add(label)
    links.push({
      key: `${p.host_ip}-${label}`,
      label,
      url: accessURL(p.host_port),
      hostPort: p.host_port,
      containerPort: p.container_port,
    })
  }
  return links
}

export function primaryPortLink(ports: PortRow[] = [], path?: string | null, hostPort?: number | null): PortLink | null {
  const links = containerPortLinks(ports)
  let chosen: PortLink | undefined
  if (hostPort && Number.isInteger(hostPort) && hostPort > 0 && hostPort <= 65535) {
    chosen = links.find((link) => link.hostPort === hostPort)
    if (!chosen) chosen = { key: `override-${hostPort}`, label: String(hostPort), url: accessURL(hostPort), hostPort, containerPort: 0 }
  }
  if (!chosen) {
    if (!links.length) return null
    chosen = [...links].sort((a, b) => {
      const ai = WEB_PORTS.indexOf(a.containerPort)
      const bi = WEB_PORTS.indexOf(b.containerPort)
      return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi)
    })[0]
  }
  return { ...chosen, url: accessURL(chosen.hostPort, path) }
}