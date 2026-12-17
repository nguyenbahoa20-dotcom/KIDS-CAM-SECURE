$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repo

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Chưa có Node.js 20+. Cài Node.js LTS rồi mở PowerShell mới.' }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw 'Không tìm thấy npm. Cài Node.js LTS rồi mở PowerShell mới.' }
$nodeVersion = [version](& node -p 'process.versions.node')
if ($nodeVersion -lt [version]'20.0') { throw "Node.js hiện tại là $nodeVersion; cần Node.js 20 trở lên." }
if (-not (Test-Path '.env')) { throw 'Thiếu file .env. Sao chép .env.example thành .env và điền cấu hình theo docs/PILOT-WINDOWS.md.' }

function Get-EnvValue([string]$name) {
  $match = [regex]::Match((Get-Content '.env' -Raw), "(?m)^\s*$name\s*=\s*([^\r\n#]*)")
  if (-not $match.Success) { return '' }
  return $match.Groups[1].Value.Trim().Trim('"').Trim("'")
}
if ((Get-EnvValue 'SESSION_SECRET') -in @('', 'CHANGE_ME')) { throw 'Hãy đặt SESSION_SECRET riêng trong .env theo docs/PILOT-WINDOWS.md.' }
if ([Text.Encoding]::UTF8.GetByteCount((Get-EnvValue 'SESSION_SECRET')) -lt 32) { throw 'SESSION_SECRET cần ít nhất 32 byte ngẫu nhiên.' }
if ((Get-EnvValue 'DATABASE_URL') -match 'example_db|user:password') { throw 'Hãy đặt DATABASE_URL trỏ tới PostgreSQL riêng của pilot.' }
if ((Get-EnvValue 'SCHOOL_NAME') -in @('', 'Example School')) { throw 'Hãy đặt SCHOOL_NAME là tên trường của bạn.' }

$userIdentity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
foreach ($secretFile in @('.env', 'go2rtc.yaml')) {
  if (Test-Path $secretFile) {
    & icacls.exe $secretFile '/inheritance:r' '/grant:r' "$($userIdentity):(M)" '*S-1-5-18:(F)' '*S-1-5-32-544:(F)' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Không thể giới hạn quyền đọc file $secretFile." }
  }
}
if (-not (Get-Command psql -ErrorAction SilentlyContinue)) {
  Write-Warning 'Không thấy psql trong PATH. Nếu npm run db:init báo lỗi kết nối, hãy cài PostgreSQL và kiểm tra DATABASE_URL.'
}

Write-Host 'Cài dependency từ package-lock.json...'
& npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw 'npm ci thất bại.' }

Write-Host 'Khởi tạo schema PostgreSQL...'
& npm.cmd run db:init
if ($LASTEXITCODE -ne 0) { throw 'Không kết nối được PostgreSQL hoặc tạo schema thất bại.' }

Write-Host 'Tạo bản ghi trường duy nhất...'
& npm.cmd run school:init
if ($LASTEXITCODE -ne 0) { throw 'Không thể tạo bản ghi trường.' }

Write-Host 'Build giao diện...'
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Build thất bại.' }

Write-Host 'Hoàn tất bước chuẩn bị. Tiếp theo chạy .\scripts\Start-Pilot-Windows.ps1'
