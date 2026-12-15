#Requires -Version 7.4
<#
.SYNOPSIS
    Fails when a tracked file has a whitespace error.

.DESCRIPTION
    Compares the empty tree with HEAD, so every line of every tracked file is checked, not only
    the lines a change touched.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$emptyTree = git hash-object -t tree /dev/null
if ($LASTEXITCODE -ne 0) { throw 'git could not name the empty tree.' }

git diff --check $emptyTree HEAD
if ($LASTEXITCODE -ne 0) { throw 'Tracked files have whitespace errors.' }
