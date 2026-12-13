<#
.SYNOPSIS
dockerman 部署产物自检：能跑就跑，不能跑就明确跳过，不因缺工具而假报成功。
用法：powershell -ExecutionPolicy Bypass -File scripts/verify.ps1 [-AllowTidy]
#>
[CmdletBinding()]
param(
    [switch]$AllowTidy
)

# Go/npm 把进度写到 stderr，PowerShell 默认当 NativeCommandError；Continue + 2>&1 收成文本处理。
$ErrorActionPreference = 'Continue'
$env:GOPROXY = 'https://goproxy.cn,direct'
$env:GOTOOLCHAIN = 'local'
$env:CGO_ENABLED = '0'
$env:npm_config_yes = 'true' # 避免 npx 在缺包时挂起等待交互确认

$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$script:WebDir   = Join-Path $script:RepoRoot 'web'
$script:Toolchain = Join-Path $script:RepoRoot '.toolchain'
$script:DistHtml = Join-Path $script:RepoRoot 'internal/frontend/dist/index.html'
$script:Results  = New-Object System.Collections.Generic.List[object]

# 沙箱/受限环境常拒绝 %TEMP% 与用户级 go-build 缓存；把 Go 的缓存、模块缓存、
# 临时目录全部收敛到工作区内，保证脚本在这种环境下也能真实跑而非误报 FAIL。
$gopath = Join-Path $script:Toolchain 'gopath'
$gotmp  = Join-Path $script:Toolchain 'gotmp'
foreach ($d in @($gopath, (Join-Path $gopath 'pkg/mod'), (Join-Path $script:Toolchain 'gocache'), $gotmp)) {
    if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
}
$env:GOPATH     = $gopath
$env:GOMODCACHE = Join-Path $gopath 'pkg/mod'
$env:GOCACHE    = Join-Path $script:Toolchain 'gocache'
$env:GOTMPDIR   = $gotmp
$env:TMP        = $gotmp
$env:TEMP       = $gotmp

function Add-Result {
    param([string]$Name, [string]$Status, [string]$Detail = '')
    $script:Results.Add([pscustomobject]@{ Name = $Name; Status = $Status; Detail = $Detail })
    $color = switch ($Status) { 'PASS' { 'Green' } 'FAIL' { 'Red' } default { 'Yellow' } }
    Write-Host ('[{0,-4}] {1} {2}' -f $Status, $Name, $Detail) -ForegroundColor $color
}

function Invoke-Check {
    param(
        [string]$Name,
        [scriptblock]$Cmd,
        [string]$FailPattern,
        [string]$SuccessPattern = '',
        [string]$WorkDir = ''
    )
    if (-not $WorkDir) { $WorkDir = $script:RepoRoot }
    Push-Location $WorkDir
    try {
        $global:LASTEXITCODE = 0
        $out = (& $Cmd 2>&1 | Out-String)
        $code = $global:LASTEXITCODE
    } finally {
        Pop-Location
    }
    $text = [string]$out
    $trim = $text.Trim()
    if ($trim.Length -gt 800) { $trim = $trim.Substring(0, 800) + ' …(已截断)' }

    # 判定：文本标记优先（PASS/FAIL/error TS/built in），退出码只作为兜底，不单看它。
    $verdict = 'PASS'
    $why = "退出码 $code"
    if ($FailPattern -ne '' -and $text -match $FailPattern) {
        $verdict = 'FAIL'; $why = "输出含失败标记（退出码 $code）"
    } elseif ($SuccessPattern -ne '' -and $text -notmatch $SuccessPattern) {
        $verdict = 'FAIL'; $why = "输出缺少成功标记（退出码 $code）"
    } elseif ($code -ne 0) {
        $verdict = 'FAIL'; $why = "退出码 $code"
    }
    Add-Result -Name $Name -Status $verdict -Detail $why
    if ($verdict -eq 'FAIL' -and $trim -ne '') {
        Write-Host $trim -ForegroundColor DarkGray
    }
}

# ---------- Go ----------
$script:GoCmd = $null
if (Test-Path $script:Toolchain) {
    $hit = Get-ChildItem -Path $script:Toolchain -Recurse -Filter go.exe -File -ErrorAction SilentlyContinue |
           Select-Object -First 1
    if ($hit) { $script:GoCmd = $hit.FullName }
}
if (-not $script:GoCmd) {
    $g = Get-Command go -ErrorAction SilentlyContinue
    if ($g) { $script:GoCmd = $g.Source }
}

if (-not $script:GoCmd) {
    Add-Result 'go mod tidy' 'SKIP' '跳过：本机未找到 Go（.toolchain/go.exe 或 PATH）'
    Add-Result 'go build ./...' 'SKIP' '跳过：本机未找到 Go'
    Add-Result 'go test ./... -count=1' 'SKIP' '跳过：本机未找到 Go'
} else {
    Write-Host ("使用 Go: {0}" -f $script:GoCmd) -ForegroundColor DarkGray
    $goFail = '(?im)(^FAIL|build failed|cannot find|undefined:|^# |panic:|no required module)'
    if ($AllowTidy) {
        Invoke-Check -Name 'go mod tidy' -Cmd { & $script:GoCmd mod tidy } `
            -FailPattern '(?im)(error|cannot find|go: updates to go.mod needed)'
    } else {
        Add-Result 'go mod tidy' 'SKIP' '默认跳过：会改写 go.mod/go.sum；需显式加 -AllowTidy'
    }
    Invoke-Check -Name 'go build ./...' -Cmd { & $script:GoCmd build ./... } -FailPattern $goFail
    Invoke-Check -Name 'go test ./... -count=1' -Cmd { & $script:GoCmd test ./... -count=1 } `
        -FailPattern '(?im)(^FAIL|--- FAIL|panic:|build failed|^# )' `
        -SuccessPattern '(?m)(^ok\s|PASS|no test files|\[no test files\])'
}

# ---------- Node / 前端 ----------
$script:NpmCmd = $null
$script:NpxCmd = $null
$n = Get-Command npm -ErrorAction SilentlyContinue
$x = Get-Command npx -ErrorAction SilentlyContinue
if ($n) { $script:NpmCmd = $n.Source }
if ($x) { $script:NpxCmd = $x.Source }

if (-not $script:NpmCmd) {
    Add-Result 'npm --version' 'SKIP' '跳过：本机未找到 npm'
    Add-Result 'npx tsc --noEmit' 'SKIP' '跳过：本机未找到 npm'
    Add-Result 'npx vite build' 'SKIP' '跳过：本机未找到 npm'
} else {
    Invoke-Check -Name 'npm --version' -Cmd { & $script:NpmCmd --version } `
        -FailPattern '(?i)(ERR!|not found)' -SuccessPattern '\d+\.\d+\.\d+'
    if (-not $script:NpxCmd -or -not (Test-Path (Join-Path $script:WebDir 'node_modules'))) {
        $why = '跳过：npx 不可用或 web/node_modules 未安装（先执行 cd web; npm ci）'
        Add-Result 'npx tsc --noEmit' 'SKIP' $why
        Add-Result 'npx vite build' 'SKIP' $why
    } else {
        Invoke-Check -Name 'npx tsc --noEmit' -WorkDir $script:WebDir `
            -Cmd { & $script:NpxCmd tsc --noEmit } `
            -FailPattern '(?i)(error TS|ERR!|Cannot find|TS\d{4})'
        Invoke-Check -Name 'npx vite build' -WorkDir $script:WebDir `
            -Cmd { & $script:NpxCmd vite build } `
            -FailPattern '(?i)(error|ERR!|build failed|could not resolve)' `
            -SuccessPattern 'built in'
    }
}

# ---------- Compose 配置 ----------
$script:DockerCmd = $null
$d = Get-Command docker -ErrorAction SilentlyContinue
if ($d) { $script:DockerCmd = $d.Source }
if (-not $script:DockerCmd) {
    Add-Result 'docker compose config -q' 'SKIP' '跳过：本机无 Docker'
} else {
    $global:LASTEXITCODE = 0
    $cv = (& $script:DockerCmd compose version 2>&1 | Out-String)
    $ccode = $global:LASTEXITCODE
    if ($ccode -ne 0 -or $cv -notmatch '(?i)compose') {
        Add-Result 'docker compose config -q' 'SKIP' '跳过：docker compose 插件不可用'
    } else {
        Invoke-Check -Name 'docker compose config -q' `
            -Cmd { & $script:DockerCmd compose config -q } `
            -FailPattern '(?i)(error|invalid|failed|yaml:|unsupported)'
    }
}

# ---------- 前端产物（go:embed all:dist 依赖它） ----------
if (-not (Test-Path -LiteralPath $script:DistHtml)) {
    Add-Result 'internal/frontend/dist/index.html' 'FAIL' '文件不存在：请先执行 cd web; npm ci; npm run build'
} elseif ((Get-Item -LiteralPath $script:DistHtml).Length -le 0) {
    Add-Result 'internal/frontend/dist/index.html' 'FAIL' '文件为空'
} else {
    $distMB = (Get-Item -LiteralPath $script:DistHtml).Length / 1MB
    $distSize = if ($distMB -lt 0.01) { '0 MB' } else { '约 {0:N2} MB ≈ {1:N2} GB' -f $distMB, ($distMB / 1024) }
    Add-Result 'internal/frontend/dist/index.html' 'PASS' ("非空，$distSize")
}

# ---------- 汇总 ----------
Write-Host ''
Write-Host '==== 汇总 ====' -ForegroundColor Cyan
foreach ($r in $script:Results) {
    $color = switch ($r.Status) { 'PASS' { 'Green' } 'FAIL' { 'Red' } default { 'Yellow' } }
    Write-Host ('  [{0,-4}] {1} — {2}' -f $r.Status, $r.Name, $r.Detail) -ForegroundColor $color
}
$pass = @($script:Results | Where-Object { $_.Status -eq 'PASS' }).Count
$fail = @($script:Results | Where-Object { $_.Status -eq 'FAIL' }).Count
$skip = @($script:Results | Where-Object { $_.Status -eq 'SKIP' }).Count
Write-Host ("PASS={0}  FAIL={1}  SKIP={2}" -f $pass, $fail, $skip)
if ($fail -gt 0) {
    Write-Host '存在 FAIL，验证未通过。' -ForegroundColor Red
    exit 1
}
Write-Host '未发现 FAIL；SKIP 项按提示补齐环境后复跑。' -ForegroundColor Green
exit 0
