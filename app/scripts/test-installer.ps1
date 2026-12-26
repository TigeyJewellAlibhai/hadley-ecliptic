# Installs, starts, updates and removes the app on a real Windows. GitHub runs this before a release. It removes an installed copy, so do not run it on your own computer.
param([string]$Setup)
$ErrorActionPreference = "Stop"
$Setup = (Resolve-Path $Setup).Path
$dir = "$env:LOCALAPPDATA\Programs\Hadley Ecliptic"; $exe = "$dir\Hadley Ecliptic.exe"; $settings = "$env:APPDATA\Hadley Ecliptic"
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\HadleyEcliptic"
$links = @("$([Environment]::GetFolderPath('Programs'))\Hadley Ecliptic.lnk", "$([Environment]::GetFolderPath('Desktop'))\Hadley Ecliptic.lnk")
function Check($what, $ok) { if (-not $ok) { throw "FAILED: $what" }; Write-Host "ok: $what" }
function Run($file) { (Start-Process -FilePath $file -ArgumentList "/S" -Wait -PassThru).ExitCode }
function StopApp { Get-Process "Hadley Ecliptic" -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 3 }

# Settings from the time when the app had its first name are copied over at the first start.
New-Item -ItemType Directory -Force "$env:APPDATA\Hadley Astra\online" | Out-Null; Set-Content "$env:APPDATA\Hadley Astra\online\old.txt" "kept"

Check "installs" ((Run $Setup) -eq 0)
Check "program is there" (Test-Path $exe)
foreach ($l in $links) { Check "shortcut $l" ((New-Object -ComObject WScript.Shell).CreateShortcut($l).TargetPath -eq $exe) }
$listed = (Get-ItemProperty $key).DisplayVersion; $built = (Get-Item $exe).VersionInfo.ProductVersion
Check "listed in Windows settings as version $listed, the program says $built" ($listed -and $built.Trim() -match "^$([regex]::Escape($listed))(\.0)?$")
Check "licence files are there" ((Test-Path "$dir\LICENSE.txt") -and (Test-Path "$dir\THIRD_PARTY_NOTICES.txt"))

Start-Process $exe
$title = ""; for ($i = 0; $i -lt 40 -and -not $title; $i++) { Start-Sleep 1; $title = (Get-Process "Hadley Ecliptic" -ErrorAction SilentlyContinue | Where-Object MainWindowTitle | Select-Object -First 1).MainWindowTitle }
Check "starts and shows a window: '$title'" ($title -eq "Hadley Ecliptic")
Check "old settings were copied" (Test-Path "$settings\online\old.txt")
Check "refuses to update while the app is open" ((Run $Setup) -eq 2)
Check "and leaves it whole" ((Test-Path $exe) -and (Test-Path "$dir\resources\app\dist\app.js"))
StopApp

Set-Content "$dir\leftover.txt" "from an older version"
Check "updates" ((Run $Setup) -eq 0)
Check "nothing old is left" (-not (Test-Path "$dir\leftover.txt"))
Check "settings are kept" (Test-Path "$settings\online\old.txt")

Start-Process "$dir\Uninstall.exe" "/S" -Wait
for ($i = 0; $i -lt 30 -and (Test-Path $dir); $i++) { Start-Sleep 1 }
Check "uninstalls" (-not (Test-Path $dir) -and -not (Test-Path $key) -and -not (Test-Path $links[0]) -and -not (Test-Path $links[1]))
Check "settings stay" (Test-Path "$settings\online\old.txt")
