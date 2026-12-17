$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pidFile = Join-Path $repo '.pilot-server.pid'
if (-not (Test-Path $pidFile)) { Write-Host 'Không tìm thấy tiến trình pilot đang chạy.'; exit 0 }
$record = Get-Content $pidFile -Raw | ConvertFrom-Json
$process = Get-Process -Id ([int]$record.pid) -ErrorAction SilentlyContinue
if ($process -and $process.StartTime.ToUniversalTime().Ticks -eq [long]$record.startedUtcTicks) {
  & taskkill.exe /PID ([int]$record.pid) /T /F | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Không thể dừng KidsCam. Hãy đóng tiến trình thủ công.' }
}
Remove-Item $pidFile -Force
Write-Host 'Đã dừng KidsCam.'
