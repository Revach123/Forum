# BRETLER offline copy - update script (runs from the USB drive, needs internet).
# Downloads the latest forum content into forum-data.js. When something changed,
# the previous copy is kept as forum-prev.js so FORUM.html can show what changed.
$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
$siteFile = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'forum-site.txt'
if (-not (Test-Path -LiteralPath $siteFile)) { throw 'forum-site.txt is missing - update the drive once from the forum page (logged in)' }
$site = (Get-Content -Raw -LiteralPath $siteFile).Trim().TrimEnd('/')
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $dir
$enc = New-Object System.Text.UTF8Encoding($false)
$tmp = Join-Path $dir 'bretler-new.tmp'
# personal read-only key (written to the drive by the forum page); without it the server refuses
$keyFile = Join-Path $dir 'forum-key.txt'
if (-not (Test-Path -LiteralPath $keyFile)) { throw 'forum-key.txt is missing - update the drive once from the forum page (logged in)' }
$xk = ([IO.File]::ReadAllText($keyFile, $enc)).Trim()
Write-Host 'Downloading BRETLER content...'
Invoke-WebRequest -UseBasicParsing -Uri ($site + '/api/forum?op=export&fmt=js&xk=' + $xk) -OutFile $tmp
$new = [IO.File]::ReadAllText($tmp, $enc)
if (-not $new.StartsWith('window.BRETLER_DATA={"hash":"')) { Remove-Item $tmp; throw 'Unexpected answer from the server' }
$h = [regex]::Match($new, '"hash":"(\w+)"').Groups[1].Value
$data = Join-Path $dir 'forum-data.js'
if (Test-Path -LiteralPath $data) {
  $old = [IO.File]::ReadAllText($data, $enc)
  $oh = [regex]::Match($old, '"hash":"(\w+)"').Groups[1].Value
  if ($oh -and $oh -ne $h) {
    [IO.File]::WriteAllText((Join-Path $dir 'forum-prev.js'), ('window.BRETLER_PREV=' + $old.Substring($old.IndexOf('=') + 1)), $enc)
    Write-Host 'Changes found - previous copy kept for comparison.'
  } else { Write-Host 'No changes since the last update.' }
}
Move-Item -Force -LiteralPath $tmp -Destination $data
# newer viewer page, if available
try {
  $viewer = Join-Path $dir 'BRETLER.new.tmp'
  Invoke-WebRequest -UseBasicParsing -Uri ($site + '/offline/FORUM.html') -OutFile $viewer
  if ((Get-Item -LiteralPath $viewer).Length -gt 2000) { Move-Item -Force -LiteralPath $viewer -Destination (Join-Path $dir 'FORUM.html') } else { Remove-Item $viewer }
} catch { Write-Host 'Viewer page not updated (kept the existing one).' }
Write-Host 'Done. Opening FORUM.html ...'
Start-Process (Join-Path $dir 'FORUM.html')
