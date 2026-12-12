#Requires -Version 7.4
<#
.SYNOPSIS
    Fails when a relative Markdown link points at a missing file or outside the repository.

.DESCRIPTION
    Scans every tracked *.md file. Web, mail and same-page anchor links are skipped; the
    anchor part of any other link is ignored, so only the target file is checked.
#>
[CmdletBinding()]
param(
    [string] $Root = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
$Root = [IO.Path]::GetFullPath($Root)
$failures = [Collections.Generic.List[string]]::new()
$files = git -C $Root ls-files -- '*.md'
if ($LASTEXITCODE -ne 0) { throw "git ls-files failed in '$Root'." }

foreach ($file in $files) {
    $path = Join-Path $Root $file
    $lineNumber = 0
    foreach ($line in Get-Content -LiteralPath $path) {
        $lineNumber++
        foreach ($match in [regex]::Matches($line, '\]\(([^)\s]+)\)')) {
            $target = $match.Groups[1].Value
            if ($target -match '^(?:[a-z][a-z0-9+.-]*:|#)') { continue }
            $filePart = [Uri]::UnescapeDataString(($target -split '#', 2)[0])
            $resolved = [IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $path) $filePart))
            $relative = [IO.Path]::GetRelativePath($Root, $resolved)
            if ([IO.Path]::IsPathRooted($relative) -or ($relative -split '[\\/]')[0] -eq '..') {
                $failures.Add("${file}:${lineNumber}: '$target' resolves outside the repository.")
            }
            elseif (-not (Test-Path -LiteralPath $resolved)) {
                $failures.Add("${file}:${lineNumber}: '$target' does not exist.")
            }
        }
    }
}

if ($failures.Count -gt 0) {
    $failures | ForEach-Object { Write-Host $_ }
    throw "$($failures.Count) broken Markdown link(s)."
}
Write-Host "Markdown links passed: $(@($files).Count) file(s)."
