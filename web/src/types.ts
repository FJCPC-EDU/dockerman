export interface 容器 {
  Id: string
  Names: string[]
  Image: string
  ImageID: string
  Command: string
  Created: number
  State: string
  Status: string
  Ports: { IP: string; PrivatePort: number; PublicPort: number; Type: string }[]
  Labels: Record<string, string> | null
}

export interface 镜像 {
  Id: string
  RepoTags: string[]
  Created: number
  Size: number
  Labels: Record<string, string> | null
  Containers: number
}

export interface 卷 {
  Name: string
  Driver: string
  Mountpoint: string
  Labels: Record<string, string> | null
  Scope: string
}

export interface 网络 {
  Name: string
  Id: string
  Driver: string
  Scope: string
  Containers?: Record<string, unknown>
  IPAM?: { Config?: { Subnet?: string; Gateway?: string }[] }
}

export interface 编排项目 {
  name: string
  root: string
  composeFile: string
  services: number
  updatedAt: string
  containers: number
  running: number
  status: string
}

export interface 总览 {
  engineVersion: string
  os: string
  arch: string
  containers: number
  running: number
  paused: number
  stopped: number
  images: number
  volumes: number
  networks: number
  driver: string
  operatingSystem: string
  cpus: number
  memory: number
}

export interface 设置 {
  engine: string
  apiVersion: string
  projectRoot: string
}

export interface 健康 {
  ok: boolean
  engine: string
  apiVersion?: string
  error?: string
}

export interface 拉取进度 {
  status?: string
  id?: string
  progress?: string
  error?: string
}

export interface 导航项 {
  container: string
  title: string
  lanUrl: string
  wanUrl: string
  category: string
  auto: boolean
  port?: string
  overridden: boolean
  hidden: boolean
}

export type 页面 = '总览' | '容器' | '镜像' | '编排' | '卷' | '网络' | '设置'

export interface 定时任务 {
  id: number
  name: string
  kind: 'container' | 'compose'
  target: string
  action: 'start' | 'stop' | 'restart'
  schedule: string
  enabled: boolean
  describe?: string
  lastRun?: string
  lastStatus?: string
  lastError?: string
  nextRun?: string
  createdAt?: string
}