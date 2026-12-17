$ErrorActionPreference = 'Stop'
$gatewayDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Push-Location $gatewayDir
try {
  docker compose stop
  if ($LASTEXITCODE -ne 0) { throw 'Không dừng được gateway.' }
} finally {
  Pop-Location
}
