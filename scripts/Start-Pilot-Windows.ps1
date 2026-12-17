$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repo

if (-not (Test-Path '.env')) { throw 'Thiếu file .env. Chạy Setup-Pilot-Windows.ps1 trước.' }
if (-not (Test-Path 'dist/index.html')) { throw 'Chưa build app. Chạy Setup-Pilot-Windows.ps1 trước.' }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw 'Không tìm thấy npm. Cài Node.js LTS rồi mở PowerShell mới.' }

$envText = Get-Content '.env' -Raw
function Get-EnvValue([string]$name) {
  $match = [regex]::Match($envText, "(?m)^\s*$name\s*=\s*([^\r\n#]*)")
  if (-not $match.Success) { return '' }
  return $match.Groups[1].Value.Trim().Trim('"').Trim("'")
}
if ((Get-EnvValue 'SESSION_SECRET') -in @('', 'CHANGE_ME')) { throw 'Hãy đặt SESSION_SECRET trong .env.' }
if ([Text.Encoding]::UTF8.GetByteCount((Get-EnvValue 'SESSION_SECRET')) -lt 32) { throw 'SESSION_SECRET cần ít nhất 32 byte ngẫu nhiên.' }
if ((Get-EnvValue 'DATABASE_URL') -match 'example_db|user:password') { throw 'Hãy cấu hình DATABASE_URL trong .env.' }
if ((Get-EnvValue 'SCHOOL_NAME') -in @('', 'Example School')) { throw 'Hãy đặt SCHOOL_NAME trong .env.' }
if ((Get-EnvValue 'NODE_ENV') -notin @('', 'production')) {
  throw 'NODE_ENV trong .env phải để trống hoặc là production.'
}
$bindHost = if (Get-EnvValue 'HOST') { Get-EnvValue 'HOST' } else { '127.0.0.1' }
if ($bindHost -notin @('127.0.0.1', 'localhost')) {
  throw 'Pilot chỉ cho phép HOST=127.0.0.1 hoặc localhost. Không mở app ra mạng LAN.'
}
$portMatch = [regex]::Match($envText, '(?m)^\s*PORT\s*=\s*(\d+)')
$port = if ($portMatch.Success) { [int]$portMatch.Groups[1].Value } else { 3001 }
$streamBase = Get-EnvValue 'CAMERA_STREAM_BASE'
if (-not $streamBase) { throw 'Hãy cấu hình CAMERA_STREAM_BASE tới go2rtc trên máy này.' }
$streamUri = $null
if (-not [uri]::TryCreate($streamBase, [System.UriKind]::Absolute, [ref]$streamUri) -or $streamUri.Scheme -ne 'http' -or $streamUri.Host -notin @('127.0.0.1', 'localhost', '::1')) {
  throw 'Pilot chỉ chấp nhận go2rtc HTTP tại loopback, ví dụ http://127.0.0.1:1984.'
}
if (-not (Test-NetConnection -ComputerName $streamUri.Host -Port $streamUri.Port -InformationLevel Quiet -WarningAction SilentlyContinue)) {
  throw "Không thấy go2rtc tại $($streamUri.Host):$($streamUri.Port). Hãy chạy go2rtc trước rồi thử lại."
}
$pidFile = Join-Path $repo '.pilot-server.pid'
if (Test-Path $pidFile) {
  $record = Get-Content $pidFile -Raw | ConvertFrom-Json
  $oldProcess = Get-Process -Id ([int]$record.pid) -ErrorAction SilentlyContinue
  if ($oldProcess -and $oldProcess.StartTime.ToUniversalTime().Ticks -eq [long]$record.startedUtcTicks) { throw "KidsCam đang chạy (PID $($record.pid)). Mở http://localhost:$port hoặc chạy Stop-Pilot-Windows.ps1." }
  Remove-Item $pidFile -Force
}

$logDir = Join-Path $repo 'logs'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$previousNodeEnv = $env:NODE_ENV
$env:NODE_ENV = 'production'
try {
  $process = Start-Process -FilePath (Get-Command npm.cmd).Source -ArgumentList @('start') -WorkingDirectory $repo -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logDir 'server.log') -RedirectStandardError (Join-Path $logDir 'server-error.log') -PassThru
} finally {
  $env:NODE_ENV = $previousNodeEnv
}
@{ pid = $process.Id; startedUtcTicks = $process.StartTime.ToUniversalTime().Ticks } | ConvertTo-Json -Compress | Set-Content $pidFile -NoNewline

$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  if (-not (Get-Process -Id $process.Id -ErrorAction SilentlyContinue)) { break }
  try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 2 -UseBasicParsing
    if ($response.StatusCode -eq 200) { $ready = $true; break }
  } catch { Start-Sleep -Seconds 1 }
}
if (-not $ready) {
  Get-Content (Join-Path $logDir 'server-error.log') -Tail 20 -ErrorAction SilentlyContinue
  throw 'KidsCam chưa khởi động được. Xem logs/server-error.log.'
}
Start-Process "http://localhost:$port"
Write-Host "KidsCam đang chạy cục bộ tại http://localhost:$port. Dừng bằng .\scripts\Stop-Pilot-Windows.ps1"
