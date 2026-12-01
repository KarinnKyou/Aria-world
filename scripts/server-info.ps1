# 记录 llama-server 的启动参数与端点自述，供 bench.json 引用。
$ErrorActionPreference = "Stop"
$out = Join-Path (Split-Path -Parent $PSScriptRoot) "var\sim\server.json"
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
$proc = Get-CimInstance Win32_Process -Filter "Name = 'llama-server.exe'" | Select-Object -First 1
if (-not $proc) { throw "llama-server.exe not running" }
$cmd = $proc.CommandLine
$args = @{}
$patterns = @{
    ngl     = '-ngl\s+(\S+)'
    ctx     = '-c\s+(\S+)'
    ctk     = '-ctk\s+(\S+)'
    ctv     = '-ctv\s+(\S+)'
    fa      = '-fa\s+(\S+)'
    device  = '--device\s+(\S+)'
    parallel= '--parallel\s+(\S+)'
}
foreach ($key in $patterns.Keys) {
    $m = [regex]::Match($cmd, $patterns[$key])
    if ($m.Success) { $args[$key] = $m.Groups[1].Value }
}
$info = [ordered]@{
    capturedAt = (Get-Date).ToString("o")
    pid        = $proc.ProcessId
    exe        = $proc.ExecutablePath
    startedAt  = $proc.CreationDate
    commandLine= $cmd
    args       = $args
}
$info | ConvertTo-Json -Depth 5 | Set-Content -Path $out -Encoding utf8
Write-Output "written: $out"
Get-Content $out -Raw
