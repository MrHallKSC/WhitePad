<#
.SYNOPSIS
    ONE-TIME: registers WhitePad in Entra ID for OpenID Connect sign-in (ID
    token only, no client secret) with Teacher and Student app roles, and
    prints the TenantId and ClientId for New-WhitePadSite.ps1 /
    appsettings.Production.json. See docs/DEPLOY-IIS.md.

.DESCRIPTION
    Needs the Microsoft.Graph PowerShell module and an Application
    Administrator (or Global Administrator) sign-in. Safe to re-run: finds the
    existing registration by name and keeps its roles.

    What it creates:
      - App registration, single tenant, Web platform.
      - Redirect URIs https://<HostName>/signin-oidc and /signout-callback-oidc
        (and https://localhost:5001/signin-oidc for development with -IncludeDev).
      - Front-channel logout URL https://<HostName>/signout-oidc.
      - ID tokens enabled; no access tokens, no secret.
      - App roles "Teacher" (may start rooms; the name WhitePad checks is
        Auth:TeacherRole) and "Student".
      - Service principal with "User assignment required" ON (unless
        -AssignmentOptional): only people assigned to WhitePad can sign in.

    Afterwards, in Entra > Enterprise applications > <DisplayName> > Users and
    groups: assign the staff group the Teacher role and the pupils group the
    Student role. (Assigning groups needs Entra ID P1, which A3/A5 include;
    otherwise assign people one by one.)

.EXAMPLE
    .\New-EntraAppRegistration.ps1 -HostName whitepad.example.sch.uk
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string] $HostName,
    [string] $DisplayName = 'WhitePad',
    [switch] $IncludeDev,
    [switch] $AssignmentOptional
)
$ErrorActionPreference = 'Stop'
Import-Module Microsoft.Graph.Applications
Connect-MgGraph -Scopes 'Application.ReadWrite.All' -NoWelcome

# signin-oidc for sign-in; signout-callback-oidc so Entra returns to WhitePad after sign-out.
$redirects = @("https://$HostName/signin-oidc", "https://$HostName/signout-callback-oidc")
if ($IncludeDev) { $redirects += 'https://localhost:5001/signin-oidc' }
$web = @{
    RedirectUris = $redirects
    LogoutUrl = "https://$HostName/signout-oidc"
    ImplicitGrantSettings = @{ EnableIdTokenIssuance = $true; EnableAccessTokenIssuance = $false }
}

$app = Get-MgApplication -Filter "displayName eq '$DisplayName'" | Select-Object -First 1

# Keep roles that already exist (their ids must not change), add any missing.
$roles = @()
if ($app) { $roles = @($app.AppRoles) }
$wanted = @(
    @{ Value = 'Teacher'; DisplayName = 'Teacher'; Description = 'Staff: can start WhitePad rooms and see students'' boards.' },
    @{ Value = 'Student'; DisplayName = 'Student'; Description = 'Pupils: can join WhitePad rooms under their own name.' }
)
foreach ($role in $wanted) {
    if (-not ($roles | Where-Object Value -eq $role.Value)) {
        $roles += @{
            Id = [guid]::NewGuid().ToString()
            AllowedMemberTypes = @('User')
            Value = $role.Value
            DisplayName = $role.DisplayName
            Description = $role.Description
            IsEnabled = $true
        }
    }
}

if (-not $app) {
    $app = New-MgApplication -DisplayName $DisplayName -SignInAudience 'AzureADMyOrg' -Web $web -AppRoles $roles
    Write-Host "Created app registration $($app.Id)"
} else {
    Update-MgApplication -ApplicationId $app.Id -Web $web -AppRoles $roles
    Write-Host "Updated app registration $($app.Id)"
}

$sp = Get-MgServicePrincipal -Filter "appId eq '$($app.AppId)'" | Select-Object -First 1
if (-not $sp) { $sp = New-MgServicePrincipal -AppId $app.AppId; Write-Host "Created service principal" }
Update-MgServicePrincipal -ServicePrincipalId $sp.Id -AppRoleAssignmentRequired:(-not $AssignmentOptional)
if ($AssignmentOptional) {
    Write-Host "User assignment required: OFF. Anyone in the school can sign in (as a student unless given the Teacher role)."
} else {
    Write-Host "User assignment required: ON. Assign groups under Enterprise applications > $DisplayName > Users and groups:"
    Write-Host "  staff group -> Teacher, pupils group -> Student."
}

$tenant = (Get-MgContext).TenantId
Write-Host ""
Write-Host "For New-WhitePadSite.ps1 (or appsettings.Production.json on the server):"
Write-Host "  -TenantId $tenant -ClientId $($app.AppId)"
Write-Host "Redirect URIs: $($redirects -join ', ')"
