#Requires -Version 7.4
<#
.SYNOPSIS
    Lets Electron's sandbox start on a Linux CI runner.

.DESCRIPTION
    Ubuntu blocks the unprivileged user namespaces the sandbox needs. The window tests run with
    the sandbox on, as the application does, so the restriction is lifted for the job. Does
    nothing on other systems.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

if (-not $IsLinux) { return }

sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
if ($LASTEXITCODE -ne 0) { throw 'sysctl could not lift the user namespace restriction.' }
