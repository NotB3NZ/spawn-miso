# Native Windows x64 acceptance for Miso Spawn v0.1.0

Use a Windows 10 or 11 x64 desktop with a fresh standard user profile and no global Node.js. Use Windows PowerShell 5.1 and Command Prompt. The two local fixtures exercise a clean install and an upgrade while Miso is running. The older fixture is an earlier audit build with a temporary version of 0.0.9. Neither fixture needs a GitHub release.

## Transfer and check

Copy the entire `release/acceptance/windows-x64` folder from the Mac to `%USERPROFILE%\MisoTest` on the Windows machine. Keep the inner ZIPs intact. The destination must contain the following files.

| Folder | Files |
| --- | --- |
| `candidate` | `install.ps1`, `latest.json`, `SHA256SUMS`, `miso-spawn-0.1.0-win32-x64.zip` |
| `previous` | `latest.json`, `SHA256SUMS`, `miso-spawn-0.0.9-win32-x64.zip` |

Run the following in a fresh, non-elevated Windows PowerShell. Retain this session for the PATH and preference comparisons. Record the OS version, display resolution, scaling, execution policy and any warnings. The test profile should have at least 2 GiB of free space for updates.

```powershell
$ErrorActionPreference = 'Stop'
$test = Join-Path $env:USERPROFILE 'MisoTest'
$candidate = Join-Path $test 'candidate'
$previous = Join-Path $test 'previous'
$root = Join-Path $env:LOCALAPPDATA 'Programs\Miso Spawn'
$config = Join-Path $env:APPDATA 'Miso Spawn\config.json'
$before = [Environment]::GetEnvironmentVariable('Path','User')
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Use a standard user session.' }
if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Use a native Windows x64 machine.' }
if ($env:MISO_CONFIG_DIR -or (Test-Path $root) -or (Test-Path $config) -or
    (Get-Command spawn-miso,node -ErrorAction SilentlyContinue)) { throw 'Use a fresh profile without Node.js or Miso.' }
Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber
Get-ExecutionPolicy -List
Get-AuthenticodeSignature "$candidate\install.ps1" | Select-Object Status,StatusMessage
function Check-File($path, $expected) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash -ne $expected) { throw "Hash mismatch for $path" }
}
Check-File "$candidate\miso-spawn-0.1.0-win32-x64.zip" '50f67e31da82ffb50b2463356ceba126de41b1601e7d518d59abbe2b17a802b5'
Check-File "$previous\miso-spawn-0.0.9-win32-x64.zip" '2490cf7e32ee5ccc9caabf0d1ddfc127eaac90f9e31fe27750ec5a336476384d'
Check-File "$candidate\install.ps1" '8420d605a7c46a8e1564739085a986880d11378a985715990e6d9455df88c5af'
$env:MISO_RELEASE_DIR = $candidate
& "$candidate\install.ps1" -Version v0.1.0
if (-not (Test-Path "$root\bin\spawn-miso.cmd")) { throw 'Launcher missing.' }
if (([Environment]::GetEnvironmentVariable('Path','User') -split ';') -notcontains "$root\bin") { throw 'PATH missing.' }
Get-AuthenticodeSignature "$root\current\Miso Spawn.exe" | Select-Object Status,StatusMessage
& "$root\current\resources\cli-runtime\node.exe" -p "process.arch + ' ' + process.version"
```

Expect `x64 v24.24.0`. If Windows blocks the script or executable, record the exact message and stop that test. Keep the system’s execution policy, SmartScreen and file provenance intact. A signed build may be needed to finish the run.

## Fresh terminals and desktop

Open a **new PowerShell** from the Start menu. A child of the original shell can inherit its old PATH. Set the fixture in each session that runs maintenance.

```powershell
Get-Command spawn-miso -All
Get-Command node -ErrorAction SilentlyContinue
spawn-miso --version
spawn-miso --help
spawn-miso status
spawn-miso
```

Expect one installed `spawn-miso.cmd`, no Node command, version `0.1.0` and `Miso is away.` Use Up and Down, Enter and Escape to visit **View Commands**, **About Miso** and **Customize Miso**. Change a preset, toggle an interaction, restore defaults, and check that **Uninstall Miso** defaults to **Cancel**. Select **Summon Miso**, wait for roaming, then close the terminal with the menu open.

Open **Command Prompt** independently from the Start menu.

```bat
where spawn-miso
where node
spawn-miso --version
spawn-miso status
spawn-miso start
spawn-miso config set size 144
spawn-miso config set walkingSpeed 96
spawn-miso config show
spawn-miso update
spawn-miso
```

Expect one launcher, no global Node, roaming after closure, an already-roaming response and immediate live changes. With network access and only the pre-release on GitHub, the update check should report that no stable release is available and keep the installed version. Check menu navigation in Command Prompt, dismiss Miso, and exit. Run `spawn-miso status` and `spawn-miso start`. Open a second PowerShell and run `spawn-miso start` again. Look for one visible overlay. Use `spawn-miso stop` and confirm the overlay closes, status is away, and app processes exit. Repeat the start and stop from the menu.

With Miso roaming, perform the [physical desktop checks](ACCEPTANCE.md#physical-desktop-checks) using a mouse. Record every result, including any restriction or missing hardware. Then leave Miso running with a custom size and speed.

### Pointer capture and taskbar

Use a physical mouse for this check. Record Windows build, primary display scale, taskbar position and whether auto-hide is enabled. Run `spawn-miso config reset` and `spawn-miso config set walkingSpeed 16` so the starting sprite is easier to target.

1. Click once on the body. Expect a run. After pacing resumes, press on the body and move upward about 18 pixels without releasing. Pause as the overlay expands, then move to the center of the work area. Expect Miso to stay held and follow the pointer.
2. Keep the button down for 65 seconds. From another terminal, set `spawn-miso config set size 216`. Expect deferred feedback. Release at mid-height. Expect a fall, landing, return to the strip and the new size. Repeat from the head and tail with a quick upward motion, and at the minimum size of 54.
3. If Miso drops early, record whether the button was still physically down, whether the drop happened during expansion or later motion, and whether she followed further movement. Record the sprite size, display scale, starting region and the result of three repeats. Use a separate row for any simulated input.
4. With a scratch editor behind the overlay, select text through a transparent region, then start a selection outside Miso and cross her body with the button down. Repeat after a drag and release. Verify the taskbar stays usable during a carry and the resting sprite sits above the work-area boundary. Check whether clicks through empty pixels reach the editor and clicks on opaque pixels trigger Miso.

The [capture investigation](ACCEPTANCE.md#pointer-capture-follow-up) records the prior simulated result. A physical early drop on Windows would be a separate failure.

## Removal, reinstall and running update

Return to the original PowerShell. The absolute launcher works even when this shell still has the pre-install PATH. Verify the default uninstall preserves the exact config. Verify reinstall and both terminal commands again.

```powershell
$cli = Join-Path $root 'bin\spawn-miso.cmd'
$saved = (Get-FileHash $config).Hash
& $cli uninstall --yes
if ($LASTEXITCODE -or (Test-Path $root) -or $before -ne [Environment]::GetEnvironmentVariable('Path','User')) { throw 'Removal or PATH restoration failed.' }
Check-File $config $saved
& "$candidate\install.ps1" -Version v0.1.0
Check-File $config $saved
& $cli config show
& $cli start
& $cli uninstall --yes
Check-File $config $saved
```

Install the temporary older version and start it. To exercise the stable update channel offline, make a disposable copy of the candidate with a simulated stable response. Use a second copy with a bad checksum to test rejection. The candidate remains a pre-release.

```powershell
$env:MISO_RELEASE_DIR = $previous
& "$candidate\install.ps1" -Version v0.0.9
& $cli --version
& $cli start
$stable = Join-Path $test 'stable-test'
Copy-Item $candidate $stable -Recurse
Set-Content -Path "$stable\latest.json" -Encoding ASCII -Value '{"tag_name":"v0.1.0","draft":false,"prerelease":false}'
$bad = Join-Path $test 'bad-checksum'
Copy-Item $stable $bad -Recurse
$name = 'miso-spawn-0.1.0-win32-x64.zip'
Set-Content -Path "$bad\SHA256SUMS" -Encoding ASCII -Value (('0' * 64) + '  ' + $name)
$env:MISO_RELEASE_DIR = $bad
& $cli update
if ($LASTEXITCODE -eq 0) { throw 'Checksum rejection expected.' }
& $cli --version
& $cli status
Check-File $config $saved
```

Expect a checksum error, version `0.0.9`, the same running overlay and unchanged preferences. For a locked-file retry, open a second PowerShell and run the following. Keep it open at the prompt.

```powershell
$exe = "$env:LOCALAPPDATA\Programs\Miso Spawn\current\Miso Spawn.exe"
$handle = [IO.File]::Open($exe, 'Open', 'Read', 'Read')
try { Read-Host 'Press Enter to release this test handle' } finally { $handle.Dispose() }
```

In the original shell run `$env:MISO_RELEASE_DIR = $stable` and then `& $cli update`. If Windows blocks the move, record the error and check for the previous version, restored running state and intact preferences. Release the handle before retrying. If the lock does not prevent a move, record the result and repeat the running upgrade on a fresh 0.0.9 installation.

```powershell
$env:MISO_RELEASE_DIR = $stable
& $cli update
if ($LASTEXITCODE) { throw 'Update failed.' }
& $cli --version
& $cli status
Check-File $config $saved
& $cli config show
& $cli uninstall --yes --remove-preferences
if ($LASTEXITCODE -or (Test-Path $root) -or (Test-Path $config) -or
    $before -ne [Environment]::GetEnvironmentVariable('Path','User')) { throw 'Purge or PATH restoration failed.' }
```

Expect a shutdown and restart, version `0.1.0`, roaming, retained settings, then removal of the launcher, application and test preferences. In a new PowerShell and Command Prompt, confirm the launcher no longer resolves. Record the host, commands, expected and observed results, pass/fail/unverified status, and input method. Repeat protection checks on the downloaded pre-release because local copies may have different provenance.
