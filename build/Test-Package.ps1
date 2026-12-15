#Requires -Version 7.4
<#
.SYNOPSIS
    Installs the package built on this runner, opens Hollow Moon in it, and checks that it gets the next version.

.DESCRIPTION
    Runs from the repository root after `npm run package`, on the operating system that built the package.
    It installs (Windows, Linux) or mounts (macOS) the package in `out`, then:

    - opens Hollow Moon in the packaged app (S13);
    - opens it with no update feed, which leaves Studio working and logs the failure (S13.4);
    - builds the next version, one patch up, into `out-update` (Windows and Linux);
    - checks that the app gets it: on Windows and Linux it downloads the package from `out-update` and
      installs it on quit; on macOS it shows where to download it (S13.2, S13.3).

    Linux runs the app under `xvfb-run`; Ubuntu's user namespace restriction is lifted beforehand by
    Initialize-ElectronSandbox.ps1. The AppImage runs from a copy, because updating replaces the file and
    `out` keeps the one the release attaches.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$temp = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [IO.Path]::GetTempPath() }
$target = Join-Path $temp 'studio'

function Invoke-Native {
    param([Parameter(Mandatory)][string[]]$Command)

    if ($IsLinux) { $Command = @('xvfb-run', '-a') + $Command }
    & $Command[0] $Command[1..($Command.Length - 1)]
    if ($LASTEXITCODE -ne 0) { throw "'$($Command -join ' ')' exited with $LASTEXITCODE." }
}

# The executable under test, and what the update check expects to find.
if ($IsWindows) {
    $installer = Get-ChildItem out -Filter '*.exe' | Where-Object Name -NotLike '*uninstaller*' | Select-Object -First 1
    Start-Process -FilePath $installer.FullName -ArgumentList '/S', "/D=$target" -Wait
    $executable = Join-Path $target 'SubZeroDev Studio.exe'
    if (-not (Test-Path $executable)) { throw "The installer left no $executable" }
}
elseif ($IsLinux) {
    New-Item -ItemType Directory -Force $target | Out-Null
    Copy-Item (Get-ChildItem out -Filter '*.AppImage').FullName $target
    $executable = (Get-ChildItem $target -Filter '*.AppImage' | Select-Object -First 1).FullName
    chmod +x $executable
}
else {
    $dmg = (Get-ChildItem out -Filter '*.dmg' | Select-Object -First 1).FullName
    hdiutil attach $dmg -nobrowse -readonly -mountpoint $target
    if ($LASTEXITCODE -ne 0) { throw "hdiutil could not mount $dmg." }
    $app = Join-Path $target 'SubZeroDev Studio.app'
    codesign --verify --deep --strict --verbose=2 $app
    if ($LASTEXITCODE -ne 0) { throw "$app is not signed correctly." }
    $signature = codesign --display --verbose=2 $app 2>&1 | Out-String
    Write-Host $signature
    if ($signature -notmatch '(?m)^Signature=adhoc') { throw "$app is not ad-hoc signed." }
    $executable = Join-Path $app 'Contents/MacOS/SubZeroDev Studio'
    $architectures = (lipo -archs $executable).Trim() -split '\s+'
    Write-Host "Architectures: $architectures"
    foreach ($architecture in 'x86_64', 'arm64') {
        if ($architecture -notin $architectures) { throw "The app has no $architecture slice." }
    }
}

Invoke-Native @('npm', 'run', 'smoke:packaged', '--', '--executable', $executable)

# S13.4: an update feed that cannot be reached leaves Studio working, and is logged.
Invoke-Native @('node', 'scripts/smoke-update.ts', '--executable', $executable, '--expect', 'failure')

# The next version is one patch up; `out-update` holds its package and update metadata, built from the
# same `dist` as the package under test. macOS only shows where to download it, so builds nothing.
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$parts = $version -split '[.+-]'
$next = "$($parts[0]).$($parts[1]).$([int]$parts[2] + 1)"

if ($IsMacOS) {
    Invoke-Native @('node', 'scripts/smoke-update.ts', '--executable', $executable, '--expect', 'notice', '--version', $next)
    return
}

npx electron-builder --publish never "-c.extraMetadata.version=$next" '-c.directories.output=out-update'
if ($LASTEXITCODE -ne 0) { throw 'electron-builder could not build the next version.' }

# S13.2 and S13.3. On Linux the update writes the new AppImage beside the old one, under its own name,
# and removes the old one.
$update = @('node', 'scripts/smoke-update.ts', '--executable', $executable, '--expect', 'install', '--version', $next, '--feed', 'out-update')
if ($IsLinux) {
    $installed = Join-Path (Split-Path $executable) (Get-ChildItem out-update -Filter '*.AppImage' | Select-Object -First 1).Name
    $update += @('--installed', $installed)
}
Invoke-Native $update
