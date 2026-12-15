# KyoWorks installer round trip on this PC: install a Setup.exe silently into a test folder, run the installed app's
# --check, start it and wait for its window, start a second copy (it must hand off and exit), QUIT it, then uninstall
# silently and check nothing is left. The app's data goes to a folder of its own (KYOWORKS_DATA), so a KyoWorks you are
# running is not touched. Nothing is downloaded.
#   powershell -ExecutionPolicy Bypass -File scripts\kyoworks_installer_test.ps1 -Setup <path to KyoWorks-x.y.z-Setup.exe>
param([Parameter(Mandatory = $true)][string]$Setup, [string]$Work = '')
$ErrorActionPreference = 'Stop'
if (-not $Work) { $Work = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) '..\build_out\installer_test\run' }
$Work = [IO.Path]::GetFullPath($Work); $inst = Join-Path $Work 'inst'; $data = Join-Path $Work 'data'
if (Test-Path $Work) { Remove-Item -Recurse -Force $Work }
New-Item -ItemType Directory -Force $data | Out-Null
$env:KYOWORKS_DATA = $data
# The test copy has the same AppId as a KyoWorks you installed: its uninstall would take your uninstall entry and your
# Start Menu / desktop shortcuts with it. They are saved here and put back at the end.
$mine = 'HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\{6F2B8C1E-4A7D-4E39-9C52-8D1F0B7A3E64}_is1'
$links = @((Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\KyoWorks.lnk'), (Join-Path ([Environment]::GetFolderPath('Desktop')) 'KyoWorks.lnk'))
New-Item -ItemType Directory -Force "$Work\saved" | Out-Null
cmd.exe /c "reg query `"$mine`" >nul 2>&1 && reg export `"$mine`" `"$Work\saved\uninstall.reg`" /y >nul 2>&1"
$i = 0; foreach ($l in $links) { if (Test-Path $l) { Copy-Item $l "$Work\saved\link$i.lnk" }; $i++ }
function Restore-Mine {
  if (Test-Path "$Work\saved\uninstall.reg") { cmd.exe /c "reg import `"$Work\saved\uninstall.reg`" >nul 2>&1" }
  $i = 0; foreach ($l in $links) { if ((Test-Path "$Work\saved\link$i.lnk") -and -not (Test-Path $l)) { Copy-Item "$Work\saved\link$i.lnk" $l }; $i++ }
}
trap { Restore-Mine; break }                            # a step that throws still puts them back
$fail = @()
function Step($name, $ok, $detail = '') { Write-Output ('{0,-4} {1} {2}' -f ($(if ($ok) { 'OK' } else { 'FAIL' })), $name, $detail); if (-not $ok) { $script:fail += $name } }

$p = Start-Process $Setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/NOICONS', "/DIR=`"$inst`"", "/LOG=`"$Work\install.log`"" -Wait -PassThru
Step 'install' ($p.ExitCode -eq 0 -and (Test-Path "$inst\KyoWorks.exe")) "exit $($p.ExitCode)"

$p = Start-Process "$inst\KyoWorks.exe" -ArgumentList '--check' -Wait -PassThru -RedirectStandardOutput "$Work\check.out" -RedirectStandardError "$Work\check.err"
Step 'self-check (--check)' ($p.ExitCode -eq 0) "exit $($p.ExitCode)"

$app = Start-Process "$inst\KyoWorks.exe" -PassThru
$port = $null; for ($i = 0; $i -lt 60 -and -not $port; $i++) { Start-Sleep -Milliseconds 500; if (Test-Path "$data\instance.json") { $port = (Get-Content "$data\instance.json" | ConvertFrom-Json).port } }
$ping = $null; if ($port) { try { $ping = Invoke-RestMethod "http://127.0.0.1:$port/api/ping" } catch { } }
Step 'server answers' ($ping -and $ping.app -eq 'kyoworks') "port $port, version $($ping.version)"
$title = ''; for ($i = 0; $i -lt 40 -and -not $title; $i++) { Start-Sleep -Milliseconds 500; $title = (Get-Process -Id $app.Id -ErrorAction SilentlyContinue).MainWindowTitle }
Step 'window opens' ($title -eq 'KyoWorks') "title '$title'"

$second = Start-Process "$inst\KyoWorks.exe" -PassThru
Step 'second start hands off' ($second.WaitForExit(15000) -and (Get-Process -Id $app.Id -ErrorAction SilentlyContinue)) ''

if ($port) { try { Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/api/quit" -ContentType 'application/json' -Body '{}' | Out-Null } catch { } }
Step 'QUIT stops it' ($app.WaitForExit(10000)) ''

$p = Start-Process "$inst\unins000.exe" -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=`"$Work\uninstall.log`"" -Wait -PassThru
Start-Sleep 3
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{6F2B8C1E-4A7D-4E39-9C52-8D1F0B7A3E64}_is1'
Step 'uninstall' ($p.ExitCode -eq 0 -and -not (Test-Path $inst) -and -not (Test-Path $key)) "exit $($p.ExitCode)"

Restore-Mine
Step 'your own install left as it was' ((-not (Test-Path "$Work\saved\uninstall.reg")) -or (Test-Path "Registry::HKEY_CURRENT_USER\$($mine.Substring(5))")) ''
if ($fail.Count) { Write-Output "FAILED: $($fail -join ', ') (logs in $Work)"; exit 1 }
Write-Output 'installer round trip passed'
