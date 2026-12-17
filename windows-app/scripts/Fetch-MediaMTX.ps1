$ErrorActionPreference = 'Stop'

$version = '1.22.1'
$assetName = "mediamtx_v${version}_windows_amd64.zip"
$expectedSha256 = '6e089bab90e6bc95ac1493665935c27c6f0c317df085785f14ed704c366b80a2'
$releaseBase = "https://github.com/bluenviron/mediamtx/releases/download/v$version"
$vendorDir = Join-Path $PSScriptRoot '..\vendor'
$vendorDir = [IO.Path]::GetFullPath($vendorDir)
$tempDir = Join-Path ([IO.Path]::GetTempPath()) ("kidscam-mediamtx-" + [Guid]::NewGuid().ToString('N'))
$zipPath = Join-Path $tempDir $assetName
$extractDir = Join-Path $tempDir 'extract'

try {
  New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
  New-Item -ItemType Directory -Path $vendorDir -Force | Out-Null
  Invoke-WebRequest -Uri "$releaseBase/$assetName" -OutFile $zipPath
  $sha256 = [Security.Cryptography.SHA256]::Create()
  try {
    $actualSha256 = [BitConverter]::ToString($sha256.ComputeHash([IO.File]::ReadAllBytes($zipPath))).Replace('-', '').ToLowerInvariant()
  } finally {
    $sha256.Dispose()
  }
  if ($actualSha256 -ne $expectedSha256) {
    throw 'Không khớp SHA-256 MediaMTX; đã hủy tải binary.'
  }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $extractDir)
  $mediaBinary = Join-Path $extractDir 'mediamtx.exe'
  if (-not (Test-Path -LiteralPath $mediaBinary)) { throw 'Gói tải không chứa mediamtx.exe.' }
  Copy-Item -LiteralPath $mediaBinary -Destination (Join-Path $vendorDir 'mediamtx.exe') -Force
  $license = Get-ChildItem -LiteralPath $extractDir -File | Where-Object { $_.Name -match '^(?i)license(\.txt)?$' } | Select-Object -First 1
  if ($license) {
    Copy-Item -LiteralPath $license.FullName -Destination (Join-Path $vendorDir 'MEDIAMTX-LICENSE.txt') -Force
  } else {
    Invoke-WebRequest -Uri "https://raw.githubusercontent.com/bluenviron/mediamtx/v$version/LICENSE" -OutFile (Join-Path $vendorDir 'MEDIAMTX-LICENSE.txt')
  }
  Write-Host "MediaMTX $version downloaded and SHA-256 verified."
} finally {
  if (Test-Path -LiteralPath $tempDir) { Remove-Item -LiteralPath $tempDir -Recurse -Force }
}
