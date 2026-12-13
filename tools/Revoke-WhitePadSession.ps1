<#
.SYNOPSIS
  List WhitePad sign-ins or revoke one browser or iPad session on the IIS server.
.EXAMPLE
  .\Revoke-WhitePadSession.ps1 -Username pupil@example.org
.EXAMPLE
  .\Revoke-WhitePadSession.ps1 -SessionId <id-from-list> -WhatIf
#>
[CmdletBinding(SupportsShouldProcess = $true, DefaultParameterSetName = 'List')]
param(
    [Parameter(ParameterSetName = 'List')][string] $Username,
    [Parameter(Mandatory = $true, ParameterSetName = 'Revoke')]
    [ValidatePattern('^[0-9a-fA-F]{32}$')][string] $SessionId,
    [string] $DataPath = 'C:\ProgramData\WhitePad'
)
$ErrorActionPreference = 'Stop'
$folder = Join-Path $DataPath 'sessions'
if ($PSCmdlet.ParameterSetName -eq 'Revoke') {
    $file = Join-Path $folder ($SessionId.ToLowerInvariant() + '.json')
    $entry = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    if ($PSCmdlet.ShouldProcess("$($entry.Username) $($entry.Kind) $SessionId", 'Revoke WhitePad session')) {
        Remove-Item -LiteralPath $file
    }
    return
}

Get-ChildItem -LiteralPath $folder -File -Filter '*.json' | Where-Object {
    $_.BaseName -match '^[0-9a-f]{32}$'
} | ForEach-Object {
    $entry = Get-Content -LiteralPath $_.FullName -Raw | ConvertFrom-Json
    if (-not $Username -or $entry.Username -eq $Username) {
        [pscustomobject]@{
            SessionId = $_.BaseName
            Username = $entry.Username
            Kind = $entry.Kind
            Created = $entry.Created
            Expires = $entry.Expires
            AccountId = $entry.AccountId
        }
    }
}
