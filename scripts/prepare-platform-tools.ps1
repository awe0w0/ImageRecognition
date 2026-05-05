$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$zipPath = Join-Path $projectRoot "platform-tools-latest-windows.zip"
$extractRoot = Join-Path $projectRoot "platform-tools"
$adbPath = Join-Path $extractRoot "platform-tools\adb.exe"
$downloadUrl = "https://dl.google.com/android/repository/platform-tools-latest-windows.zip"

if (Test-Path $adbPath) {
  Write-Host "platform-tools already prepared: $adbPath"
  exit 0
}

if (-not (Test-Path $zipPath)) {
  Write-Host "Downloading Android platform-tools from $downloadUrl"
  Invoke-WebRequest -Uri $downloadUrl -OutFile $zipPath
}

if (Test-Path $extractRoot) {
  Remove-Item -LiteralPath $extractRoot -Recurse -Force
}

Write-Host "Extracting platform-tools..."
Expand-Archive -LiteralPath $zipPath -DestinationPath $extractRoot -Force

if (-not (Test-Path $adbPath)) {
  throw "platform-tools extraction completed, but adb.exe was not found at $adbPath"
}

Write-Host "platform-tools ready: $adbPath"
