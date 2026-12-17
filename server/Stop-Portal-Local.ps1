$ErrorActionPreference = 'Stop'
$serverRoot = $PSScriptRoot
$composeFile = Join-Path $serverRoot 'compose.local.yaml'
$envFile = Join-Path $serverRoot '.env.local'
$docker = (Get-Command docker.exe -ErrorAction SilentlyContinue).Source
if (!$docker) { $docker = 'C:\Program Files\Docker\Docker\resources\bin\docker.exe' }
if (!(Test-Path -LiteralPath $envFile)) { Write-Host 'Portal local chưa được khởi tạo.'; exit 0 }
& $docker compose --file $composeFile --env-file $envFile down
if ($LASTEXITCODE -ne 0) { throw "Không dừng được portal local (exit $LASTEXITCODE)." }
Write-Host 'Đã dừng portal local. Dữ liệu test vẫn còn trong volume Docker; không có cổng local đang được phục vụ.' -ForegroundColor Green
