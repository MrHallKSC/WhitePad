<#
.SYNOPSIS
    Builds WhitePad (web app + server, Release, framework-dependent, net10.0)
    and deploys it to the WhitePad IIS site with a timestamped backup of the
    previous build. See docs/DEPLOY-IIS.md.

.DESCRIPTION
    1. npm ci + npm run build (src/WhitePad.Web -> src/WhitePad.Server/wwwroot),
       then dotnet publish to .\publish (gitignored).
    2. Leaves out the repo's appsettings.Production.json (it belongs to the
       Docker test server); the site keeps its own, written by New-WhitePadSite.ps1.
    3. Writes app_offline.htm into the site folder so IIS stops the app and
       releases the files. Rooms are saved to disk as it stops and come back
       when it starts; students and the teacher reconnect by themselves.
    4. Copies the previous build to WhitePad-backups\<timestamp>.
    5. Mirrors the new build into the site folder (robocopy), never touching
       appsettings.Production.json.
    6. Removes app_offline.htm, then checks /health reports the new version.
    7. Keeps the newest -KeepBackups backups (default 5).

    Exit code 0 when deployed and healthy, 1 when the health check fails.

    Version discipline (CLAUDE.md, "Versioning"): bump VERSION and add a
    CHANGELOG entry for every release; this refuses a version that is already
    deployed unless -Force.

.NOTES
    ASCII only. Run from a workstation with the .NET 10 SDK, Node.js 20+ and
    admin rights on the server (the site folder is reached over the admin share).
    Deploy outside lesson time where possible.

.EXAMPLE
    .\tools\Publish-WhitePad.ps1 -Server apps-server -HostName whitepad.example.sch.uk
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string] $Server,
    [Parameter(Mandatory = $true)][string] $HostName,
    [string] $SitePath = 'C$\inetpub\WhitePad',   # relative to \\$Server\
    [switch] $SkipBuild,
    [switch] $Force,
    [int] $KeepBackups = 5
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$web  = Join-Path $repo 'src\WhitePad.Web'
$proj = Join-Path $repo 'src\WhitePad.Server\WhitePad.Server.csproj'
$pub  = Join-Path $repo 'publish'
$dest = "\\$Server\$SitePath"
$backups = "\\$Server\$(Split-Path $SitePath -Parent)\WhitePad-backups"
$healthUrl = "https://$HostName/health"

$version = (Get-Content (Join-Path $repo 'VERSION') -Raw).Trim()
Write-Host "Deploying WhitePad v$version to $dest"

if (-not (Test-Path "$dest\appsettings.Production.json")) {
    throw "No appsettings.Production.json in $dest. Run tools\New-WhitePadSite.ps1 on the server first."
}
$config = Get-Content "$dest\appsettings.Production.json" -Raw | ConvertFrom-Json
if ($config.Deployment -cne 'School' -or $config.Auth.Mode -ne 'Entra' -or
    $false -ne $config.Auth.AllowAnonymousStudents -or $null -eq $config.Auth.AllowAnonymousStudents -or
    -not ($config.AzureAd.TenantId -as [guid]) -or -not ($config.AzureAd.ClientId -as [guid])) {
    throw "Configure the School profile and Entra before publishing. See docs/DEPLOY-IIS.md."
}

if (Test-Path "$dest\WhitePad.Server.dll") {
    $deployed = (Get-Item "$dest\WhitePad.Server.dll").VersionInfo.ProductVersion
    Write-Host "Currently deployed: v$deployed"
    if ($deployed -eq $version -and -not $Force) {
        throw "Version $version is already deployed. Bump VERSION and add a CHANGELOG entry first (or -Force to redeploy)."
    }
}

if (-not $SkipBuild) {
    Push-Location $web
    try {
        & npm ci
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
    } finally { Pop-Location }

    if (Test-Path $pub) { Remove-Item $pub -Recurse -Force }
    & dotnet publish $proj -c Release -o $pub --nologo -v q
    if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed" }
}
if (-not (Test-Path "$pub\WhitePad.Server.dll") -or -not (Test-Path "$pub\wwwroot\index.html")) {
    throw "No complete publish output at $pub (run without -SkipBuild)."
}
# The repo's production settings are the Docker test server's; never ship them here.
Remove-Item "$pub\appsettings.Production.json" -Force -ErrorAction SilentlyContinue

New-Item -ItemType Directory -Force $backups | Out-Null

# Take the site offline so IIS stops the app (it saves its rooms) and releases file locks.
Set-Content -Path "$dest\app_offline.htm" -Value '<html><body style="font-family:Segoe UI,sans-serif"><h2>WhitePad is being updated</h2><p>Back in a minute. Your board is kept on your device.</p></body></html>' -Encoding ASCII
Start-Sleep -Seconds 5

if (Test-Path "$dest\WhitePad.Server.dll") {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    & robocopy $dest "$backups\$stamp" /E /NFL /NDL /NJH /NJS /XF app_offline.htm appsettings.Production.json | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Backup failed (robocopy $LASTEXITCODE); the site is still offline: remove $dest\app_offline.htm to bring it back." }
    Write-Host "Previous build backed up to $backups\$stamp"
}

# Mirror the new build in, but never touch the server's own production settings.
& robocopy $pub $dest /MIR /NFL /NDL /NJH /NJS /XF appsettings.Production.json app_offline.htm | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed with $LASTEXITCODE; the site is still offline: remove $dest\app_offline.htm once fixed." }
Remove-Item "$dest\app_offline.htm" -Force

Start-Sleep -Seconds 2
$healthy = $false
try {
    $h = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 60
    Write-Host "Health: $($h.StatusCode) $($h.Content)"
    $reported = ($h.Content | ConvertFrom-Json).version
    $healthy = ($h.StatusCode -eq 200 -and $reported -eq $version)
    if (-not $healthy) { Write-Warning "The server reports version $reported, expected $version." }
} catch { Write-Warning "Health check failed: $($_.Exception.Message)" }

# Keep the newest $KeepBackups backups (folder names are yyyyMMdd-HHmmss, so name order is date order).
$old = @(Get-ChildItem $backups -Directory | Where-Object { $_.Name -match '^\d{8}-\d{6}$' } | Sort-Object Name -Descending | Select-Object -Skip $KeepBackups)
foreach ($d in $old) { Remove-Item $d.FullName -Recurse -Force }
if ($old.Count -gt 0) { Write-Host "Removed $($old.Count) old backup(s); kept the newest $KeepBackups." }

Write-Host "Deployed v$version."
if (-not $healthy) { exit 1 }
exit 0
