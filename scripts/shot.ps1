param([string]$Url = "http://127.0.0.1:4173/")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$chrome = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) { throw "chrome not found" }
$outDir = Join-Path $root "shots"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$raw = Join-Path $env:TEMP "aria-ui-raw.png"
$profile = Join-Path $env:TEMP ("aria-ui-profile-" + [guid]::NewGuid())
& $chrome --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --virtual-time-budget=5000 --window-size=1440,1000 --user-data-dir=$profile "--screenshot=$raw" $Url | Out-Null
Start-Sleep -Milliseconds 400
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile($raw)
$bmp = New-Object System.Drawing.Bitmap 1440, 900
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.DrawImage($src, [System.Drawing.Rectangle]::new(0, 0, 1440, 900), [System.Drawing.Rectangle]::new(0, 0, 1440, 900), [System.Drawing.GraphicsUnit]::Pixel)
$g.Dispose()
$dest = Join-Path $outDir "ui-1440x900.png"
$bmp.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
$src.Dispose()
Write-Output ("[shot] " + $dest + " 1440x900 " + (Get-Item $dest).Length + " bytes")
