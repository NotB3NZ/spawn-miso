#Requires -Version 5.1
param(
    [ValidateSet('Install', 'Update', 'Uninstall', 'Purge')][string]$Action = 'Install',
    [switch]$Confirmed,
    [ValidatePattern('^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$')][string]$Version
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$repo = 'NotB3NZ/spawn-miso'
$id = 'com.misospawn.desktop'
$target = 'win32-x64'

function Get-ReleaseFile([string]$Name, [string]$Url) {
    $file = Join-Path $stage $Name
    if ($env:MISO_RELEASE_DIR) {
        if (-not [IO.Path]::IsPathRooted($env:MISO_RELEASE_DIR)) { throw 'Use an absolute fixture directory.' }
        Copy-Item -LiteralPath (Join-Path $env:MISO_RELEASE_DIR $Name) -Destination $file
    } else {
        Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $file -TimeoutSec 600
    }
    return $file
}

function Expand-MisoArchive([string]$Archive, [string]$Destination) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $prefix = [IO.Path]::GetFullPath($Destination) + [IO.Path]::DirectorySeparatorChar
    $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
    try {
        foreach ($entry in $zip.Entries) {
            $name = $entry.FullName
            if (-not $name.StartsWith("Miso Spawn-$target/", [StringComparison]::Ordinal) -or
                $name -match '(^|/)\.\.?(/|$)|[\\:*?"<>|\x00-\x1f]|[. ]/|[. ]$|//' -or
                $name -match '(?i)(^|/)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])([./]|$)' -or
                ($entry.ExternalAttributes -band 0xF0000000L) -eq 0xA0000000L -or
                ($entry.ExternalAttributes -band 0x400)) {
                throw "Unsafe archive entry: $name"
            }
            $path = [IO.Path]::GetFullPath((Join-Path $Destination $name))
            if (-not $path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
                throw 'Archive entry outside staging directory.'
            }
            if ($name.EndsWith('/')) {
                [void][IO.Directory]::CreateDirectory($path)
            } else {
                [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $path, $false)
            }
        }
    } finally {
        $zip.Dispose()
    }
}

function Get-Inventory([string]$Directory) {
    $items = Get-ChildItem -LiteralPath $Directory -Force -Recurse
    foreach ($item in $items) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link in application folder.' }
        $item.FullName.Substring($Directory.Length + 1)
    }
}

function Assert-OwnedPackage([string]$Directory) {
    $manifest = Join-Path $Directory '.miso-files'
    if (-not (Test-Path -LiteralPath $manifest -PathType Leaf) -or
        (Get-Item -LiteralPath $Directory).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Unrecognized installation at $Directory."
    }
    $expected = @(Get-Content -LiteralPath $manifest)
    $actual = @(Get-Inventory $Directory)
    if (Compare-Object $expected $actual) {
        throw "Unexpected files in $Directory. Move unrelated files out before retrying."
    }
}

function Invoke-Launcher([string]$Directory, [string]$Command) {
    $output = & (Join-Path $Directory 'spawn-miso.cmd') $Command
    if ($LASTEXITCODE -ne 0) { throw "The application did not complete $Command." }
    return ($output -join [Environment]::NewLine).Trim()
}

function Get-StagedPackage([string]$Version) {
    $file = "miso-spawn-$Version-$target.zip"
    $url = "https://github.com/$repo/releases/download/v$Version"
    $sums = Get-ReleaseFile 'SHA256SUMS' "$url/SHA256SUMS"
    $pattern = '^([a-fA-F0-9]{64})  ' + [regex]::Escape($file) + '$'
    $matchesFound = @(Select-String -LiteralPath $sums -Pattern $pattern)
    if ($matchesFound.Count -ne 1) { throw "Missing or invalid checksum for $file." }
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($stage))
    if ($drive.AvailableFreeSpace -lt 768MB) { throw 'Free at least 768 MiB for the download and staged application.' }
    $archive = Get-ReleaseFile $file "$url/$file"
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $matchesFound[0].Matches[0].Groups[1].Value) {
        throw "SHA-256 mismatch for $file."
    }
    $extract = Join-Path $stage 'extracted'
    Expand-MisoArchive $archive $extract
    $package = Join-Path $extract "Miso Spawn-$target"
    $metadata = Get-Content -Raw -LiteralPath (Join-Path $package 'resources/app/package.json') | ConvertFrom-Json
    if ($metadata.appId -ne $id -or $metadata.version -ne $Version -or
        -not (Test-Path -LiteralPath (Join-Path $package 'Miso Spawn.exe') -PathType Leaf) -or
        (Invoke-Launcher $package '--version') -ne $Version) { throw 'The application does not match the release.' }
    $manifest = Join-Path $package '.miso-files'
    [IO.File]::WriteAllText($manifest, '')
    [IO.File]::WriteAllLines($manifest, [string[]]@(Get-Inventory $package))
    return $package
}

# Keep the existing registry type and unexpanded entries, including %variables%.
function Get-UserPath {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
    try {
        if ($null -eq $key) { return '' }
        return [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    } finally {
        if ($key) { $key.Dispose() }
    }
}

function Set-UserPath([string]$Value) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
    try {
        $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
        if ($key.GetValueNames() -contains 'Path') { $kind = $key.GetValueKind('Path') }
        $key.SetValue('Path', $Value, $kind)
    } finally { $key.Dispose() }
    # Notify the desktop so terminals opened from Explorer receive the new PATH.
    if (-not ('MisoEnvironment' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MisoEnvironment {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam,
        string lParam, uint flags, uint timeout, out IntPtr result);
}
'@
    }
    $result = [IntPtr]::Zero
    [void][MisoEnvironment]::SendMessageTimeout([IntPtr]0xffff, 0x1a, [IntPtr]::Zero, 'Environment', 2, 1000, [ref]$result)
}

function Add-CommandPath {
    $old = Get-UserPath
    foreach ($entry in ($old -split ';')) {
        if ([Environment]::ExpandEnvironmentVariables($entry.Trim('"')).TrimEnd('\') -eq $bin) { return }
    }
    $next = if ($old) { "$old;$bin" } else { $bin }
    [IO.File]::WriteAllText($pathReceipt, $bin)
    Set-UserPath $next
}

function Remove-CommandPath {
    if (-not (Test-Path -LiteralPath $pathReceipt)) { return }
    if ([IO.File]::ReadAllText($pathReceipt) -ne $bin) { throw 'Invalid PATH ownership record.' }
    $entries = @( (Get-UserPath) -split ';' )
    $index = [Array]::LastIndexOf($entries, $bin)
    if ($index -ge 0) {
        $remaining = for ($i = 0; $i -lt $entries.Count; $i++) { if ($i -ne $index) { $entries[$i] } }
        Set-UserPath ($remaining -join ';')
    }
    [IO.File]::Delete($pathReceipt)
}

function Move-Package([string]$Source, [string]$Destination) {
    # The application can release its control socket before Windows releases its handles.
    for ($i = 0; $i -lt 40; $i++) {
        try { [IO.Directory]::Move($Source, $Destination); return }
        catch [IO.IOException] {
            if ($i -eq 39) { throw }
            Start-Sleep -Milliseconds 200
        }
    }
}

function Invoke-MisoInstallation([string]$Base, [string]$Preferences) {
    $root = Join-Path $Base 'Miso Spawn'
    $current = Join-Path $root 'current'
    $previous = Join-Path $root 'previous'
    $owner = Join-Path $root 'owner'
    $manager = Join-Path $root 'manager.ps1'
    $bin = Join-Path $root 'bin'
    $launcher = Join-Path $bin 'spawn-miso.cmd'
    $pathReceipt = Join-Path $root 'path-added'
    $stage = Join-Path $Base ('.miso-stage-' + [guid]::NewGuid())
    $lock = Join-Path $Base '.miso-install.lock'
    [void][IO.Directory]::CreateDirectory($Base)
    New-Item -Path $lock -ItemType Directory -ErrorAction Stop | Out-Null
    $fresh = $false
    $swapping = $false
    $running = $false
    $existing = $null
    try {
        [void][IO.Directory]::CreateDirectory($stage)
        if (Test-Path -LiteralPath $root) {
            if ((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint -or
                -not (Test-Path -LiteralPath $owner -PathType Leaf) -or [IO.File]::ReadAllText($owner) -ne $id) {
                throw "Refusing to replace an unrelated directory at $root."
            }
            if (-not (Test-Path -LiteralPath $current) -and (Test-Path -LiteralPath $previous)) {
                Assert-OwnedPackage $previous
                Move-Package $previous $current
            }
            Assert-OwnedPackage $current
            if (Test-Path -LiteralPath $previous) { throw "An interrupted update left $previous. Check the installation before retrying." }
            foreach ($entry in @(@{file=$launcher; source='manager.cmd'}, @{file=$manager; source='install.ps1'})) {
                if ((Get-FileHash -LiteralPath $entry.file).Hash -ne
                    (Get-FileHash -LiteralPath (Join-Path $current $entry.source)).Hash) {
                    throw "An installed management file has changed: $($entry.file)."
                }
            }
            $existing = Invoke-Launcher $current '--version'
            if ($existing -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid installed version.' }
        } elseif ($Action -ne 'Install') { throw 'No managed installation was found.' }
        if ($Action -eq 'Install') {
            $conflicts = @(Get-Command spawn-miso -All -ErrorAction SilentlyContinue)
            if ($conflicts | Where-Object { $_.Source -ne $launcher }) { throw 'Another spawn-miso command already exists.' }
        }
        if ($Action -in 'Install','Update') {
            $endpoint = if ($Version) { "tags/$Version" } else { 'latest' }
            try {
                $latestFile = Get-ReleaseFile 'latest.json' "https://api.github.com/repos/$repo/releases/$endpoint"
            } catch {
                if ($Action -eq 'Update' -and -not $env:MISO_RELEASE_DIR -and
                    $_.Exception.Response.StatusCode -eq 404) {
                    Write-Host "No stable release is available yet. Keeping Miso Spawn $existing."
                    return
                }
                throw
            }
            $release = Get-Content -Raw -LiteralPath $latestFile | ConvertFrom-Json
            if ($release.draft -ne $false -or $release.prerelease -isnot [bool] -or
                $release.tag_name -cnotmatch '^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') {
                throw 'Expected a published release with a vMAJOR.MINOR.PATCH tag.'
            }
            if ($Version -and $release.tag_name -cne $Version) { throw "The release tag does not match $Version." }
            if ($release.prerelease -and -not $Version) {
                throw 'Expected a stable release. Request a pre-release explicitly with -Version.'
            }
            $targetVersion = $release.tag_name.Substring(1)
            if ($existing -and [version]$targetVersion -le [version]$existing) {
                Add-CommandPath
                Write-Host "Miso Spawn $existing is up to date."
                return
            }
            $package = Get-StagedPackage $targetVersion
        }
        if ($existing) {
            $status = Invoke-Launcher $current 'status'
            $running = $status -in 'Miso is roaming.', 'Miso is starting.'
            if ($running -or $status -eq 'Miso is stopping.') { Invoke-Launcher $current 'stop' | Out-Null }
            elseif ($status -ne 'Miso is away.') { throw 'Could not confirm the application state.' }
            Move-Package $current $previous
            $swapping = $true
        }
        if ($Action -in 'Uninstall','Purge') {
            Remove-CommandPath
            [IO.File]::Delete($launcher)
            [IO.File]::Delete($manager)
            [IO.File]::Delete($owner)
            Move-Package $previous (Join-Path $stage 'removed')
            $swapping = $false
            if ($Action -eq 'Purge') { [IO.File]::Delete($Preferences) }
            foreach ($folder in $bin,$root) {
                if (@(Get-ChildItem -LiteralPath $folder -Force).Count -eq 0) { [IO.Directory]::Delete($folder) }
            }
            Write-Host 'Miso Spawn uninstalled.'
            return
        }
        if (-not $existing) {
            [void][IO.Directory]::CreateDirectory($root)
            $fresh = $true
            [IO.File]::WriteAllText($owner, $id)
            [void][IO.Directory]::CreateDirectory($bin)
            [IO.File]::Copy((Join-Path $package 'manager.cmd'), $launcher)
        }
        Move-Package $package $current
        if ((Invoke-Launcher $bin '--version') -ne $targetVersion) { throw 'The registered launcher failed verification.' }
        if ($running) { Invoke-Launcher $current 'start' | Out-Null }
        if ($fresh) { Add-CommandPath }
        if ($swapping) {
            [IO.File]::Copy((Join-Path $current 'manager.cmd'), $launcher, $true)
        }
        [IO.File]::Copy((Join-Path $current 'install.ps1'), $manager, $true)
        if ($swapping) { Move-Package $previous (Join-Path $stage 'old') }
        $swapping = $false
        Write-Host "Installed Miso Spawn $targetVersion at $root. Open a new terminal to use spawn-miso."
    } catch {
        if ($swapping) {
            if (Test-Path -LiteralPath $current) {
                try { Invoke-Launcher $current 'stop' | Out-Null } catch { Write-Warning $_ }
                Move-Package $current (Join-Path $stage 'failed')
            }
            Move-Package $previous $current
            [IO.File]::Copy((Join-Path $current 'manager.cmd'), $launcher, $true)
            [IO.File]::Copy((Join-Path $current 'install.ps1'), $manager, $true)
            [IO.File]::WriteAllText($owner, $id)
        }
        if ($fresh) {
            Remove-CommandPath
            [IO.File]::Delete($launcher)
            [IO.File]::Delete($owner)
            [IO.File]::Delete($manager)
            if (Test-Path -LiteralPath $current) { Move-Package $current (Join-Path $stage 'failed') }
            [IO.Directory]::Delete($bin)
            [IO.Directory]::Delete($root)
        }
        if ($running) { Invoke-Launcher $current 'start' | Out-Null }
        throw
    } finally {
        if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
        [IO.Directory]::Delete($lock)
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    if ($Version -and $Action -ne 'Install') { throw 'Use -Version only for installation.' }
    if ($env:OS -ne 'Windows_NT') { throw 'This installer requires Windows.' }
    $arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture
    if ($arch -ne 'X64') { throw "Unsupported Windows architecture: $arch. Windows x64 is required." }
    if ($Action -in 'Uninstall','Purge' -and -not $Confirmed) { throw 'Confirm removal with spawn-miso uninstall.' }
    $base = Join-Path $env:LOCALAPPDATA 'Programs'
    $prefs = if ($env:MISO_CONFIG_DIR) { $env:MISO_CONFIG_DIR } else { Join-Path $env:APPDATA 'Miso Spawn' }
    Invoke-MisoInstallation $base (Join-Path $prefs 'config.json')
}
