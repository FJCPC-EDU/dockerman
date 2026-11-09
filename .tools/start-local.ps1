# 本地开发/测试用:启动内存引擎 + dockerman(带上 git 与 Go 环境)
param([string]$DataDir = '.e2e-data', [string]$Port = '8080')

$root = 'C:\Users\Administrator\Desktop\deepseek\dockerman'
Set-Location $root

Get-Process dockerman, testengine -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 1

$env:PATH = "$env:PATH;$env:LOCALAPPDATA\mingit\cmd"
$env:GOPATH = "$root\.gopath"
$env:GOCACHE = "$root\.gocache"
$env:GOTMPDIR = "$root\.gotmp"

& "$root\.tools\go\bin\go.exe" build -o "$root\dockerman.exe" "$root\cmd\dockerman"
& "$root\.tools\go\bin\go.exe" build -o "$root\.tools\testengine.exe" "$root\cmd\testengine"

$eng = Start-Process -FilePath "$root\.tools\testengine.exe" -ArgumentList '-addr', '127.0.0.1:2375' -PassThru -WindowStyle Hidden `
  -RedirectStandardOutput "$root\.tools\engine.log" -RedirectStandardError "$root\.tools\engine.err"
Start-Sleep 1

$app = Start-Process -FilePath "$root\dockerman.exe" -ArgumentList '-addr', "127.0.0.1:$Port", '-engine', 'tcp://127.0.0.1:2375',
'-web', "$root\web\dist", '-project-root', "$root\project", '-data', "$root\$DataDir" -PassThru -WindowStyle Hidden `
  -RedirectStandardOutput "$root\.tools\app.log" -RedirectStandardError "$root\.tools\app.err"
Start-Sleep 2

if ($app.HasExited) {
  Write-Host "✗ 应用启动失败,日志:" -ForegroundColor Red
  Get-Content "$root\.tools\app.err" -Tail 15
} else {
  Write-Host "✓ 已启动 http://127.0.0.1:$Port (引擎 tcp://127.0.0.1:2375, 数据目录 $DataDir)" -ForegroundColor Green
}