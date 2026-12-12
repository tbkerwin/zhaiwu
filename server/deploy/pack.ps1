# ============================================
# 打包同步服务器部署 zip（在 Windows 开发机上运行）
# 产物：deploy/zhaiwu-server.zip（仅源码，node_modules 与数据不打包）
# 用法：powershell -File deploy/pack.ps1
# ============================================

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)  # server/
$deployDir = Join-Path $root 'deploy'
$zipPath = Join-Path $deployDir 'zhaiwu-server.zip'

if (Test-Path $zipPath) { Remove-Item $zipPath }
$stage = Join-Path $deployDir '_stage'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null

# 需要部署的文件
Copy-Item (Join-Path $root 'package.json') $stage
if (Test-Path (Join-Path $root 'package-lock.json')) {
  Copy-Item (Join-Path $root 'package-lock.json') $stage
}
New-Item -ItemType Directory -Path (Join-Path $stage 'src') | Out-Null
Copy-Item (Join-Path $root 'src\*') (Join-Path $stage 'src') -Recurse

Compress-Archive -Path $stage\* -DestinationPath $zipPath -Force
Remove-Item $stage -Recurse -Force

Write-Output "打包完成：$zipPath"
