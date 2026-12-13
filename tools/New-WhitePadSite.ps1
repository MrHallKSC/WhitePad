<#
.SYNOPSIS
    ONE-TIME, runs ON the Windows server as an administrator: creates the IIS
    site and app pool for WhitePad. See docs/DEPLOY-IIS.md.

.DESCRIPTION
    - Checks the ASP.NET Core Module V2 (ASP.NET Core 10 Hosting Bundle) and the
      IIS WebSocket Protocol feature are installed (students' drawings travel
      over WebSockets; without the feature SignalR falls back to slow polling).
    - App pool WhitePad: No Managed Code, AlwaysRunning, no idle timeout, no
      scheduled recycling and no overlapping recycles, one worker process, and
      the gMSA as its identity (not ApplicationPoolIdentity). WhitePad keeps
      rooms in memory: a recycle drops every connection (students reconnect,
      but it interrupts the lesson), and two worker processes at once would
      each have half the rooms.
    - Site WhitePad with ONE plain-HTTP binding on 127.0.0.1:<HttpPort> (local
      health checks only). HTTPS on 443 with the host name is added by
      win-acme (docs/DEPLOY-IIS.md) so certificate renewals keep it up to date.
    - Folders: the site (app pool identity read-only), backups (Administrators
      only), and a data folder outside the site for saved rooms and sign-in
      keys (app pool identity read/write). Saved rooms hold room and student
      tokens: nobody else may read them.
    - Writes appsettings.Production.json into the site folder if it is missing.
      It stays on the server: Publish-WhitePad.ps1 never overwrites it.

    Safe to re-run; it only creates what is missing (and re-applies the app
    pool settings and folder permissions). ASCII only.

.EXAMPLE
    # With school sign-in, once the Entra app is registered (New-EntraAppRegistration.ps1):
    .\New-WhitePadSite.ps1 -HostName whitepad.example.sch.uk -Identity 'SCHOOL\gmsa-whitepad$' `
        -AuthMode Entra -TenantId <tenant id> -ClientId <client id>
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string] $HostName,
    [Parameter(Mandatory = $true)][string] $Identity,
    [int]    $HttpPort = 8110,
    [ValidateSet('Entra')][string] $AuthMode = 'Entra',
    [string] $TenantId = 'FILL-IN',
    [string] $ClientId = 'FILL-IN',
    [string] $SitePath = 'C:\inetpub\WhitePad',
    [string] $DataPath = 'C:\ProgramData\WhitePad'
)
$ErrorActionPreference = 'Stop'
Import-Module WebAdministration
$name = 'WhitePad'

if (-not ($TenantId -as [guid]) -or -not ($ClientId -as [guid]) -or [guid]$TenantId -eq [guid]::Empty -or [guid]$ClientId -eq [guid]::Empty) {
    throw "-AuthMode Entra needs -TenantId and -ClientId (from New-EntraAppRegistration.ps1)."
}

$ancm = Get-WebGlobalModule | Where-Object Name -eq 'AspNetCoreModuleV2'
if (-not $ancm) { throw "ASP.NET Core Module V2 is not registered in IIS. Install the latest ASP.NET Core 10 Hosting Bundle and re-run." }
Write-Host "ASP.NET Core Module V2: $($ancm.Image)"

if (Get-Command Get-WindowsFeature -ErrorAction SilentlyContinue) {
    if (-not (Get-WindowsFeature Web-WebSockets).Installed) {
        throw "The IIS WebSocket Protocol feature is not installed. Run: Install-WindowsFeature Web-WebSockets"
    }
    if (-not (Get-WindowsFeature Web-AppInit).Installed) {
        Write-Warning "IIS Application Initialization is not installed, so WhitePad starts on its first request rather than with IIS (Install-WindowsFeature Web-AppInit)."
    }
} else {
    Write-Warning "Can't check Windows features here: make sure IIS 'WebSocket Protocol' is installed."
}

$inUse = Get-WebBinding | Where-Object { $_.bindingInformation -match ":$HttpPort`:" }
if ($inUse -and -not (Get-Website -Name $name -ErrorAction SilentlyContinue)) { throw "Port $HttpPort is already bound by another site." }

New-Item -ItemType Directory -Force $SitePath | Out-Null

if (-not (Test-Path "IIS:\AppPools\$name")) {
    New-WebAppPool -Name $name | Out-Null
    Write-Host "Created app pool $name"
}
$pool = "IIS:\AppPools\$name"
Set-ItemProperty $pool -Name managedRuntimeVersion -Value ''                      # No Managed Code
Set-ItemProperty $pool -Name startMode -Value AlwaysRunning
Set-ItemProperty $pool -Name processModel.idleTimeout -Value ([TimeSpan]::Zero)
Set-ItemProperty $pool -Name processModel.maxProcesses -Value 1                 # rooms live in this one process
Set-ItemProperty $pool -Name recycling.periodicRestart.time -Value ([TimeSpan]::Zero)  # no 29-hour recycle mid-lesson
Clear-ItemProperty $pool -Name recycling.periodicRestart.schedule
Set-ItemProperty $pool -Name recycling.disallowOverlappingRotation -Value $true  # never two copies writing the rooms file
# gMSA: SpecificUser with an empty password; Windows fetches the managed password.
Set-ItemProperty $pool -Name processModel -Value @{ identityType = 3; userName = $Identity; password = '' }
Write-Host "App pool identity: $Identity"

if (-not (Get-Website -Name $name -ErrorAction SilentlyContinue)) {
    New-Website -Name $name -PhysicalPath $SitePath -ApplicationPool $name -IPAddress '127.0.0.1' -Port $HttpPort | Out-Null
    Set-ItemProperty "IIS:\Sites\$name" -Name applicationDefaults.preloadEnabled -Value $true
    Write-Host "Created site $name on http://127.0.0.1:$HttpPort (local only)"
}

# Site folder readable by the app pool identity, Administrators and SYSTEM only (not inherited from C:\inetpub,
# which lets every local user read). Data folder (saved rooms with their tokens, sign-in keys) writable by it alone.
& icacls $SitePath /inheritance:r /grant:r "${Identity}:(OI)(CI)RX" "BUILTIN\Administrators:(OI)(CI)F" "NT AUTHORITY\SYSTEM:(OI)(CI)F" /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not set WhitePad folder permissions." }
$backupRoot = Join-Path (Split-Path $SitePath -Parent) 'WhitePad-backups'
New-Item -ItemType Directory -Force $backupRoot | Out-Null
& icacls $backupRoot /inheritance:r /grant:r "BUILTIN\Administrators:(OI)(CI)F" "NT AUTHORITY\SYSTEM:(OI)(CI)F" /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not set WhitePad folder permissions." }
New-Item -ItemType Directory -Force (Join-Path $DataPath 'keys') | Out-Null
& icacls $DataPath /inheritance:r /grant:r "${Identity}:(OI)(CI)M" "BUILTIN\Administrators:(OI)(CI)F" "NT AUTHORITY\SYSTEM:(OI)(CI)F" /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not set WhitePad folder permissions." }

$prod = Join-Path $SitePath 'appsettings.Production.json'
if (-not (Test-Path $prod)) {
    $json = @'
{
  "Deployment": "School",
  "Logging": { "LogLevel": { "Default": "Warning", "Microsoft.AspNetCore": "Warning", "Microsoft.AspNetCore.SignalR": "Warning" } },
  "AllowedHosts": "__HOST__;localhost;127.0.0.1",
  "AllowedOrigins": [ "https://__HOST__" ],
  "PublicHostname": "__HOST__",
  "Room": { "StateFile": "__DATA__\\rooms.json", "StaffCode": "" },
  "DataProtection": { "KeysPath": "__DATA__\\keys" },
  "Auth": { "Mode": "__MODE__", "TeacherRole": "Teacher", "AllowAnonymousStudents": false },
  "AzureAd": {
    "Instance": "https://login.microsoftonline.com/",
    "TenantId": "__TENANT__",
    "ClientId": "__CLIENT__",
    "CallbackPath": "/signin-oidc",
    "SignedOutCallbackPath": "/signout-callback-oidc"
  },
  "SchoolData": { "Enabled": false }
}
'@
    $json = $json.Replace('__HOST__', $HostName).Replace('__DATA__', $DataPath.Replace('\', '\\')).
        Replace('__MODE__', $AuthMode).Replace('__TENANT__', $TenantId).Replace('__CLIENT__', $ClientId)
    Set-Content -Path $prod -Value $json -Encoding ASCII
    Write-Host "Wrote $prod (Auth:Mode $AuthMode)"
} else {
    Write-Host "Kept the existing $prod"
}
Write-Host "Done. Next: certificate + HTTPS binding with win-acme, then Publish-WhitePad.ps1 (docs/DEPLOY-IIS.md)."
