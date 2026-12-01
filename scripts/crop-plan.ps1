Add-Type -AssemblyName System.Drawing
$raw = Join-Path $env:TEMP "plan-preview.png"
$src = [System.Drawing.Image]::FromFile($raw)
$living = New-Object System.Drawing.Bitmap 660, 250
$g = [System.Drawing.Graphics]::FromImage($living)
$g.DrawImage($src, [System.Drawing.Rectangle]::new(0,0,660,250), [System.Drawing.Rectangle]::new(0,55,660,250), [System.Drawing.GraphicsUnit]::Pixel)
$g.Dispose(); $living.Save("$PWD\docs\ui-plan-living-660x250.png", [System.Drawing.Imaging.ImageFormat]::Png); $living.Dispose()
$garden = New-Object System.Drawing.Bitmap 660, 250
$g2 = [System.Drawing.Graphics]::FromImage($garden)
$g2.DrawImage($src, [System.Drawing.Rectangle]::new(0,0,660,250), [System.Drawing.Rectangle]::new(0,330,660,250), [System.Drawing.GraphicsUnit]::Pixel)
$g2.Dispose(); $garden.Save("$PWD\docs\ui-plan-garden-660x250.png", [System.Drawing.Imaging.ImageFormat]::Png); $garden.Dispose()
$src.Dispose()
Write-Output "crops ok"
