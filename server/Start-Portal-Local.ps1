param(
  [string]$SchoolName = 'KidsCam Local Demo',
  [string]$AdminEmail = 'admin@example.test',
  [switch]$NoOpen
)

$ErrorActionPreference = 'Stop'
$serverRoot = $PSScriptRoot
$composeFile = Join-Path $serverRoot 'compose.local.yaml'
$envFile = Join-Path $serverRoot '.env.local'
$credentialFile = Join-Path $serverRoot '.portal-local-admin.txt'
$docker = (Get-Command docker.exe -ErrorAction SilentlyContinue).Source
if (!$docker) { $docker = 'C:\Program Files\Docker\Docker\resources\bin\docker.exe' }
if (!(Test-Path -LiteralPath $docker)) { throw 'Docker Desktop chưa cài. Cài và khởi động Docker Desktop trước.' }
$dockerBin = Split-Path -Parent $docker
if (Test-Path -LiteralPath (Join-Path $dockerBin 'docker-credential-desktop.exe')) {
  $env:Path = "$dockerBin;$env:Path"
}
if (!(Test-Path -LiteralPath $composeFile)) { throw 'Thiếu compose.local.yaml trong thư mục server.' }

function New-LocalSecret([int]$byteCount = 32) {
  $bytes = [byte[]]::new($byteCount)
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return ([BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

if (!(Test-Path -LiteralPath $envFile)) {
  $localEnv = @(
    'POSTGRES_USER=kidscam_local_owner'
    "POSTGRES_PASSWORD=$(New-LocalSecret)"
    "APP_DB_PASSWORD=$(New-LocalSecret)"
    "APP_KEY=$(New-LocalSecret)"
    'SCHOOL_TIMEZONE=Asia/Ho_Chi_Minh'
  )
  Set-Content -LiteralPath $envFile -Value $localEnv -Encoding ascii
}

$envValues = @{}
foreach ($line in Get-Content -LiteralPath $envFile) {
  if ($line -match '^([^#=]+)=(.*)$') { $envValues[$Matches[1]] = $Matches[2] }
}
foreach ($key in @('POSTGRES_USER','POSTGRES_PASSWORD','APP_DB_PASSWORD','APP_KEY')) {
  if (!$envValues[$key]) { throw "Thiếu $key trong .env.local. Xóa file local này rồi chạy lại script để tạo bộ secret mới." }
}
if ($envValues.APP_KEY.Length -lt 32) { throw 'APP_KEY trong .env.local phải dài ít nhất 32 ký tự.' }

$composePrefix = @('compose', '--file', $composeFile, '--env-file', $envFile)
function Invoke-LocalCompose([string[]]$ComposeArgs) {
  $allArgs = $script:composePrefix + $ComposeArgs
  & $script:docker @allArgs
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose thất bại (exit $LASTEXITCODE). Kiểm tra Docker Desktop và thử lại." }
}
function Invoke-LocalComposeCapture([string[]]$ComposeArgs) {
  $allArgs = $script:composePrefix + $ComposeArgs
  $output = & $script:docker @allArgs 2>&1
  if ($LASTEXITCODE -ne 0) { throw (($output | Out-String).Trim()) }
  return @($output | ForEach-Object { $_.ToString() })
}

$portCheck = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Parse('127.0.0.1'), 8088)
try { $portCheck.Start() } catch { throw 'Cổng local 8088 đang được ứng dụng khác dùng. Hãy đóng ứng dụng đó rồi thử lại.' } finally { $portCheck.Stop() }

Write-Host 'Khởi động portal local. Chỉ cổng 127.0.0.1:8088 được mở; không có video hoặc truy cập qua Internet.' -ForegroundColor Cyan
Invoke-LocalCompose @('up', '-d', '--build', 'database', 'api', 'caddy')

$databaseReady = $false
for ($attempt = 0; $attempt -lt 40; $attempt++) {
  try {
    $null = Invoke-LocalComposeCapture @('exec', '-T', 'database', 'pg_isready', '-U', $envValues.POSTGRES_USER, '-d', 'kidscam')
    $databaseReady = $true
    break
  } catch { Start-Sleep -Seconds 2 }
}
if (!$databaseReady) { throw 'PostgreSQL local chưa sẵn sàng. Chạy docker compose logs database để xem lỗi.' }

Invoke-LocalCompose @('--profile', 'migrate', 'run', '--rm', 'migrate')
$userCountOutput = Invoke-LocalComposeCapture @('exec', '-T', 'database', 'psql', '-U', $envValues.POSTGRES_USER, '-d', 'kidscam', '-tAc', 'SELECT count(*) FROM users;')
$userCount = [int](($userCountOutput -join '').Trim())
if ($userCount -eq 0) {
  if ($AdminEmail -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$') { throw 'AdminEmail phải là email giả lập hợp lệ, ví dụ admin@example.test.' }
  $ownerUrl = "postgres://$($envValues.POSTGRES_USER):$($envValues.POSTGRES_PASSWORD)@database:5432/kidscam"
  $bootstrapArgs = $script:composePrefix + @('run','--rm','--no-deps','-e',"DATABASE_URL=$ownerUrl",'api','node','src/bootstrap.js',$SchoolName,$AdminEmail)
  $previousErrorActionPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $bootstrapOutput = & $docker @bootstrapArgs 2>&1
    $bootstrapExitCode = $LASTEXITCODE
  } finally { $ErrorActionPreference = $previousErrorActionPreference }
  if ($bootstrapExitCode -ne 0) { throw (($bootstrapOutput | Out-String).Trim()) }
  $bootstrapText = @($bootstrapOutput | ForEach-Object { $_.ToString() }) -join "`n"
  $passwordMatch = [regex]::Match($bootstrapText, '(?m)^Temporary password \(displayed once\): ([A-Za-z0-9_-]+)\s*$')
  if (!$passwordMatch.Success) { throw 'Tạo tài khoản admin xong nhưng không lấy được mật khẩu tạm; giữ nguyên dữ liệu và xem log local.' }
  $credentials = @(
    'KidsCam Local Demo — chỉ dùng trên máy này'
    "Portal: http://localhost:8088"
    "Email admin: $AdminEmail"
    "Mật khẩu tạm: $($passwordMatch.Groups[1].Value)"
    'Sau khi đăng nhập: đổi mật khẩu, bật MFA, rồi xóa file này.'
    'Không dùng tài khoản hoặc mật khẩu này cho hệ thống thật.'
  )
  Set-Content -LiteralPath $credentialFile -Value $credentials -Encoding utf8
  Write-Host "Tài khoản bootstrap đã tạo. Mật khẩu tạm được lưu riêng trong: $credentialFile" -ForegroundColor Yellow
} else {
  Write-Host 'Đã có dữ liệu local; giữ nguyên tài khoản hiện tại.' -ForegroundColor DarkGray
}

$health = Invoke-LocalComposeCapture @('exec','-T','api','node','-e',"fetch('http://127.0.0.1:8080/health/ready').then(async r=>{console.log(r.status);process.exit(r.ok?0:1)}).catch(()=>process.exit(1))")
Write-Host 'Portal local sẵn sàng: http://localhost:8088' -ForegroundColor Green
Write-Host 'Chế độ này chỉ thử danh mục/quyền; không có RTSP, WHIP, MediaMTX hoặc chia sẻ Internet.' -ForegroundColor Yellow
if (!$NoOpen) { Start-Process 'http://localhost:8088' }
