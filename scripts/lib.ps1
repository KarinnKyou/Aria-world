# 截图/冒烟脚本共用的工具：找 Chrome、起本地 preview、读 PNG 头。
# 只被 scripts/*.ps1 dot-source，不单独执行。

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Find-Chrome {
    $candidates = @(
        "C:\Program Files\Google\Chrome\Application\chrome.exe",
        "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        (Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe")
    )
    foreach ($path in $candidates) {
        if (Test-Path -LiteralPath $path) { return $path }
    }
    throw "chrome.exe not found; pass -Chrome <path>"
}

function Start-WorldPreview {
    param(
        [Parameter(Mandatory)][string]$Root,
        [Parameter(Mandatory)][int]$Port
    )

    $node = (Get-Command node -ErrorAction Stop).Source
    $vite = Join-Path $Root "node_modules\vite\bin\vite.js"
    if (-not (Test-Path -LiteralPath $vite)) {
        throw "vite not installed at $vite; run: pnpm install"
    }

    $logDir = Join-Path $env:TEMP "aria-world-preview"
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null
    $out = Join-Path $logDir "preview.out.log"
    $err = Join-Path $logDir "preview.err.log"

    $proc = Start-Process -FilePath $node `
        -ArgumentList @($vite, "preview", "--port", "$Port", "--strictPort", "--host", "127.0.0.1") `
        -WorkingDirectory $Root -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput $out -RedirectStandardError $err

    [pscustomobject]@{
        Process = $proc
        Url     = "http://127.0.0.1:$Port/"
        OutLog  = $out
        ErrLog  = $err
    }
}

function Wait-HttpOk {
    param(
        [Parameter(Mandatory)][string]$Url,
        [Parameter(Mandatory)]$Process,
        [string]$ErrLog,
        [int]$TimeoutSec = 40
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        if ($Process.HasExited) {
            $detail = ""
            if ($ErrLog -and (Test-Path -LiteralPath $ErrLog)) {
                $detail = (Get-Content -LiteralPath $ErrLog -Raw)
            }
            throw "preview server exited (code $($Process.ExitCode)) before serving $Url`n$detail"
        }
        try {
            $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
            if ($response.StatusCode -eq 200) { return $true }
        } catch {
            Start-Sleep -Milliseconds 250
        }
    }
    throw "preview server did not answer 200 within ${TimeoutSec}s: $Url"
}

function Stop-WorldPreview {
    param([Parameter(Mandatory)]$Server)
    if ($Server.Process -and -not $Server.Process.HasExited) {
        Stop-Process -Id $Server.Process.Id -Force -ErrorAction SilentlyContinue
    }
}

function Get-FocusCenter {
    param(
        [Parameter(Mandatory)][string]$Chrome,
        [Parameter(Mandatory)][string]$Url,
        [Parameter(Mandatory)][string]$Name,
        [Parameter(Mandatory)][int]$Width,
        [Parameter(Mandatory)][int]$CaptureHeight,
        [string]$ProfileDir
    )

    if (-not $ProfileDir) { $ProfileDir = Join-Path $env:TEMP ("aria-world-dom-" + [guid]::NewGuid()) }
    New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null
    $domFile = Join-Path $env:TEMP "aria-world-dom.html"
    $logFile = Join-Path $env:TEMP "aria-world-dom.log"

    $proc = Start-Process -FilePath $Chrome -ArgumentList @(
        "--headless=new", "--disable-gpu", "--hide-scrollbars",
        "--force-device-scale-factor=1", "--virtual-time-budget=2000",
        "--window-size=$Width,$CaptureHeight",
        "--user-data-dir=$ProfileDir",
        "--dump-dom", $Url
    ) -PassThru -Wait -WindowStyle Hidden -RedirectStandardOutput $domFile -RedirectStandardError $logFile

    if ($proc.ExitCode -ne 0) { throw "chrome --dump-dom exited $($proc.ExitCode)" }
    $dom = Get-Content -LiteralPath $domFile -Raw
    if ($dom -notmatch 'data-focus="([^"]*)"') {
        throw "page did not expose data-focus; did the renderer fail?"
    }
    $map = @{}
    foreach ($pair in ($Matches[1] -split ";")) {
        $kv = $pair -split ":"
        if ($kv.Count -eq 2) { $map[$kv[0]] = $kv[1] }
    }
    if (-not $map.ContainsKey($Name)) { throw "no focus point named '$Name'" }
    $xy = $map[$Name] -split ","
    [pscustomobject]@{ X = [int]$xy[0]; Y = [int]$xy[1] }
}

function Get-PngSize {
    param([Parameter(Mandatory)][string]$Path)
    $bytes = Get-Content -LiteralPath $Path -AsByteStream -TotalCount 24
    if ($bytes.Count -lt 24) { throw "not a png (short read): $Path" }
    if (($bytes[1] -ne 80) -or ($bytes[2] -ne 78) -or ($bytes[3] -ne 71)) {
        throw "not a png (bad signature): $Path"
    }
    # IHDR 是大端 4 字节宽/高；先转 [int]，否则 -shl 会把结果截回 byte
    $w = ([int]$bytes[16] -shl 24) -bor ([int]$bytes[17] -shl 16) -bor ([int]$bytes[18] -shl 8) -bor [int]$bytes[19]
    $h = ([int]$bytes[20] -shl 24) -bor ([int]$bytes[21] -shl 16) -bor ([int]$bytes[22] -shl 8) -bor [int]$bytes[23]
    [pscustomobject]@{ Width = $w; Height = $h }
}

# 这个 Chrome 的 headless=new 里，窗口比视口高 100px：
#   --window-size=1440,1000  → 视口 1440x900，PNG 1440x1000（底部一条画布底色）。
# 所以按 W,(H+100) 截图，再把底部 100px 裁掉，得到满幅 H 的成品。
# Chrome 升级后若这个常数变了，先重测再改这里（测法见 README 的「截图」一节）。
$script:WindowSlackY = 100

function Crop-Png {
    param(
        [Parameter(Mandatory)][string]$Source,
        [Parameter(Mandatory)][string]$Destination,
        [Parameter(Mandatory)][int]$Width,
        [Parameter(Mandatory)][int]$Height,
        [int]$OffsetX = 0,
        [int]$OffsetY = 0
    )

    Add-Type -AssemblyName System.Drawing
    $src = [System.Drawing.Image]::FromFile((Resolve-Path -LiteralPath $Source).Path)
    try {
        if ($OffsetX -lt 0 -or $OffsetY -lt 0 -or ($OffsetX + $Width) -gt $src.Width -or ($OffsetY + $Height) -gt $src.Height) {
            throw "crop window ${Width}x${Height}+${OffsetX}+${OffsetY} outside $($src.Width)x$($src.Height)"
        }
        $dstRect = New-Object System.Drawing.Rectangle 0, 0, $Width, $Height
        $srcRect = New-Object System.Drawing.Rectangle $OffsetX, $OffsetY, $Width, $Height
        $dst = New-Object System.Drawing.Bitmap $Width, $Height, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
        try {
            $g = [System.Drawing.Graphics]::FromImage($dst)
            try {
                $g.DrawImage($src, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
            } finally {
                $g.Dispose()
            }
            $dst.Save($Destination, [System.Drawing.Imaging.ImageFormat]::Png)
        } finally {
            $dst.Dispose()
        }
    } finally {
        $src.Dispose()
    }
}

function Invoke-ChromeRaw {
    param(
        [Parameter(Mandatory)][string]$Chrome,
        [Parameter(Mandatory)][string]$Url,
        [Parameter(Mandatory)][string]$OutFile,
        [Parameter(Mandatory)][int]$Width,
        [Parameter(Mandatory)][int]$CaptureHeight,
        [string]$ProfileDir
    )

    if (Test-Path -LiteralPath $OutFile) { Remove-Item -LiteralPath $OutFile -Force }
    if (-not $ProfileDir) { $ProfileDir = Join-Path $env:TEMP ("aria-world-shot-" + [guid]::NewGuid()) }
    New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null

    $chromeArgs = @(
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--run-all-compositor-stages-before-draw",
        "--virtual-time-budget=2500",
        "--window-size=$Width,$CaptureHeight",
        "--user-data-dir=$ProfileDir",
        "--screenshot=$OutFile",
        $Url
    )

    & $Chrome @chromeArgs 2>&1 | Out-Null
    $code = $LASTEXITCODE
    if ($code -ne 0) { throw "chrome exited $code for $Url" }
    if (-not (Test-Path -LiteralPath $OutFile)) { throw "chrome wrote no screenshot: $OutFile" }
    return $OutFile
}

function Invoke-ChromeShot {
    param(
        [Parameter(Mandatory)][string]$Chrome,
        [Parameter(Mandatory)][string]$Url,
        [Parameter(Mandatory)][string]$OutFile,
        [Parameter(Mandatory)][int]$Width,
        [Parameter(Mandatory)][int]$Height,
        [string]$ProfileDir
    )

    $rawFile = [System.IO.Path]::ChangeExtension($OutFile, ".raw.png")
    Invoke-ChromeRaw -Chrome $Chrome -Url $Url -OutFile $rawFile `
        -Width $Width -CaptureHeight ($Height + $script:WindowSlackY) -ProfileDir $ProfileDir | Out-Null
    Crop-Png -Source $rawFile -Destination $OutFile -Width $Width -Height $Height
    Remove-Item -LiteralPath $rawFile -Force
    return $OutFile
}
