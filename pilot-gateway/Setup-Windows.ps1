$ErrorActionPreference = 'Stop'

$gatewayDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$envFile = Join-Path $gatewayDir '.env'

function ConvertFrom-SecureInput {
  param([Parameter(Mandatory = $true)][Security.SecureString]$Value)
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
}

function Test-PrivateIPv4 {
  param([Parameter(Mandatory = $true)][Net.IPAddress]$Address)
  if ($Address.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork) { return $false }
  $bytes = $Address.GetAddressBytes()
  return ($bytes[0] -eq 10) -or
    ($bytes[0] -eq 192 -and $bytes[1] -eq 168) -or
    ($bytes[0] -eq 172 -and $bytes[1] -ge 16 -and $bytes[1] -le 31) -or
    ($bytes[0] -eq 169 -and $bytes[1] -eq 254)
}

if (Test-Path -LiteralPath $envFile) {
  throw 'pilot-gateway/.env đã tồn tại. Script không ghi đè cấu hình hoặc bí mật cũ.'
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw 'Chưa tìm thấy Docker. Cài Docker Desktop từ nguồn chính thức, khởi động Docker rồi chạy lại.'
}
docker compose version | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Docker Compose chưa sẵn sàng.' }
docker info --format '{{.ServerVersion}}' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Docker Desktop chưa chạy. Khởi động Docker rồi chạy lại; script chưa hỏi thông tin camera.' }

Write-Host 'Pilot chỉ chạy trên máy gateway, không công khai camera lên Internet.' -ForegroundColor Yellow
Write-Host 'Chỉ dùng camera test không có trẻ; tắt mic/audio ở camera trước khi tiếp tục.' -ForegroundColor Yellow

$cameraSecure = Read-Host 'Nhập URL RTSP đầy đủ (nội dung được ẩn)' -AsSecureString
$viewerSecure = Read-Host 'Tạo mật khẩu xem cục bộ riêng, tối thiểu 24 ký tự (nội dung được ẩn)' -AsSecureString
$cameraUrl = ConvertFrom-SecureInput $cameraSecure
$viewerPassword = ConvertFrom-SecureInput $viewerSecure

try {
  $cameraUri = [Uri]$cameraUrl
} catch {
  throw 'URL RTSP không hợp lệ. Không tạo file cấu hình.'
}
if ($cameraUri.Scheme -notin @('rtsp', 'rtsps')) {
  throw 'Chỉ chấp nhận RTSP/RTSPS. Không tạo file cấu hình.'
}
if ($cameraUrl.Contains("'") -or $cameraUrl.Contains("`r") -or $cameraUrl.Contains("`n")) {
  throw 'URL chứa ký tự không hỗ trợ. URL-encode ký tự đặc biệt của user/password. Không tạo file cấu hình.'
}
$cameraIp = $null
if (-not [Net.IPAddress]::TryParse($cameraUri.Host, [ref]$cameraIp) -or -not (Test-PrivateIPv4 $cameraIp)) {
  throw 'Chỉ chấp nhận IPv4 riêng tư của camera (10/8, 172.16/12, 192.168/16) hoặc link-local. Không tạo file cấu hình.'
}
if ($viewerPassword.Length -lt 24 -or $viewerPassword.Contains("'") -or $viewerPassword.Contains("`r") -or $viewerPassword.Contains("`n")) {
  throw 'Mật khẩu xem phải có ít nhất 24 ký tự và không có dấu nháy đơn/xuống dòng. Không tạo file cấu hình.'
}

$envText = @"
CAMERA_RTSP_URL='$cameraUrl'
VIEWER_PASSWORD='$viewerPassword'
"@

try {
  $userSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $fileStream = [IO.FileStream]::new($envFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  $fileStream.Dispose()
  $acl = [Security.AccessControl.FileSecurity]::new()
  $acl.SetAccessRuleProtection($true, $false)
  $acl.SetOwner($userSid)
  $rule = [Security.AccessControl.FileSystemAccessRule]::new(
    $userSid,
    [Security.AccessControl.FileSystemRights]::FullControl,
    [Security.AccessControl.AccessControlType]::Allow
  )
  [void]$acl.AddAccessRule($rule)
  Set-Acl -LiteralPath $envFile -AclObject $acl
  [IO.File]::WriteAllText($envFile, $envText, [Text.UTF8Encoding]::new($false))
} catch {
  if (Test-Path -LiteralPath $envFile) { Remove-Item -LiteralPath $envFile -Force }
  throw 'Không tạo được file .env chỉ dành cho tài khoản hiện tại. File đã bị xóa; hãy kiểm tra tài khoản Windows.'
}

$cameraSecure.Dispose()
$viewerSecure.Dispose()
$cameraUrl = $null
$viewerPassword = $null
$envText = $null

Write-Host 'Đang khởi động gateway cục bộ...' -ForegroundColor Cyan
Push-Location $gatewayDir
try {
  docker compose up -d
  if ($LASTEXITCODE -ne 0) { throw 'Gateway chưa khởi động được. .env được giữ cục bộ để bạn kiểm tra.' }
} finally {
  Pop-Location
}

Write-Host 'Mở trình xem cục bộ. Tên đăng nhập: pilot-viewer; mật khẩu là mật khẩu viewer vừa tạo.' -ForegroundColor Green
Start-Process 'http://127.0.0.1:8889/testcamera/'
