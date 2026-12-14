# Deploying WhitePad on IIS (school server)

The test server runs the Docker image (see `README.md`). At school, WhitePad
runs in **IIS on a Windows server**, the same way as the school's other
in-house ASP.NET Core apps: one IIS site, a gMSA as the app pool identity, a
win-acme certificate, and server-only settings in `appsettings.Production.json`.

Register Entra first (section 7). The School profile requires Microsoft sign-in for staff and pupils.
For an existing installation, set `Deployment` to `School`, `Auth:Mode` to `Entra`,
`Auth:AllowAnonymousStudents` to `false`, and verify the IDs, exact HTTPS origin,
host and absolute storage paths before publishing. Exclude query strings from
IIS and proxy logs because join links contain credentials. Verify inherited
permissions on existing rooms, pictures and keys after setup.

The scripts are in `tools/`:

| Script | Where it runs | What it does |
|--------|---------------|--------------|
| `New-WhitePadSite.ps1` | on the server, once | IIS app pool and site, folders and permissions, `appsettings.Production.json` |
| `Publish-WhitePad.ps1` | on a workstation, every release | builds, backs up the old build, copies the new one, checks `/health` |
| `New-EntraAppRegistration.ps1` | anywhere, once, by an Entra admin | the Entra app for school sign-in |
| `Revoke-WhitePadSession.ps1` | on the server, as needed | list browser and iPad sign-ins or revoke a single session |

None of them contain school identifiers: host names, the gMSA, the tenant and
client ids are passed in when they run. Never commit `appsettings.Production.json`
from the server, tenant or client ids, or certificate thumbprints.

## 1. Server prerequisites

### Capacity planning for the pilot

For ten classes of 28 pupils, a **provisional VM allocation** is 4 vCPUs,
8 GB RAM, 60 GB disk including Windows Server, and a 1 Gbit/s network link.
These are starting estimates for IT to review. School IIS capacity has yet
to be measured.

In the [0.22.0 local benchmark](../tests/WhitePad.Load/README.md#expected-load-for-ten-full-classes),
290 connections generated 4,166 stroke batches per second. The server used
0.90 cores on average, peaked at 1.83 cores and reached 174 MiB resident
memory. The roughly 59 Mbit/s traffic estimate combines both directions
on one host. Validate actual network use on the school LAN, including
Wi-Fi contention, during a full lesson with teacher dashboards rendering.

### Windows setup

- IIS with the **WebSocket Protocol** feature: drawings travel over WebSockets,
  and without it SignalR falls back to slow polling. Application Initialization
  is recommended so WhitePad starts with IIS (saved rooms come back straight away):

  ```powershell
  Install-WindowsFeature Web-Server, Web-WebSockets, Web-AppInit
  ```

- The latest **ASP.NET Core 10 Hosting Bundle** (10.0.16 or later: it has a
  security fix). Install it after IIS, then `iisreset`. Keep it updated with
  Windows Update / the monthly .NET patches.
- A **gMSA** for the app pool, e.g. `SCHOOL\gmsa-whitepad$`, which the server is
  allowed to use (`Install-ADServiceAccount` on the server). WhitePad needs no
  database or network shares, so the gMSA needs no other rights (until the
  school data features are built: see section 8).

## 2. Create the site

On the server, as an administrator, from a copy of the repo's `tools` folder:

```powershell
.\New-WhitePadSite.ps1 -HostName whitepad.<school domain> -Identity '<DOMAIN>\gmsa-whitepad$' -TenantId <tenant-id> -ClientId <client-id>
```

This creates:

- App pool **WhitePad**: No Managed Code, always running, no idle timeout,
  **no scheduled recycling, no overlapping recycles, one worker process**.
  WhitePad keeps rooms in memory, so a recycle interrupts lessons (everyone
  reconnects by themselves, but drawing pauses) and two worker processes would
  split the rooms between them. Don't turn on web gardens or scheduled recycles.
- Site **WhitePad** in `C:\inetpub\WhitePad`, bound to `http://127.0.0.1:8110`
  only (for local checks). HTTPS comes in step 3.
- `C:\ProgramData\WhitePad` for saved rooms (`rooms.json`) and sign-in keys
  (`keys\`), outside the site folder so deployments never touch them. Only the
  gMSA, Administrators and SYSTEM can read it: saved rooms contain room and
  student tokens.
- `C:\inetpub\WhitePad\appsettings.Production.json` (only if missing) with the
  host name, the data paths and required Entra sign-in. Edit it on the server for
  anything else (section 6). It is never overwritten by a deployment.

## 3. Certificate, HTTPS binding and DNS

- Use **win-acme** to get a certificate for `whitepad.<school domain>` and add the
  HTTPS binding (SNI, `*:443:whitepad.<school domain>`) to the WhitePad site, as
  for the other apps on the server (for example Cloudflare DNS-01 validation).
  win-acme renews it and keeps the binding up to date.
- Add an internal DNS record for the host name pointing at the server.
- iPads must trust the certificate, so use a public one (win-acme / Let's
  Encrypt does), not a self-signed or internal-CA certificate unless the iPads
  are managed to trust it.

## 4. Publish

From a workstation with the .NET 10 SDK, Node.js 20+ and admin rights on the
server (the site folder is reached over `\\<server>\C$`):

```powershell
.\tools\Publish-WhitePad.ps1 -Server <server name> -HostName whitepad.<school domain>
```

It builds the web app and server, takes the site offline (`app_offline.htm`;
WhitePad saves its rooms as it stops), backs up the old build to
`C:\inetpub\WhitePad-backups\<timestamp>`, copies the new one in (keeping the
server's `appsettings.Production.json`), and checks that `/health` reports the
new version. It refuses a version that's already deployed: bump `VERSION` and
add a `CHANGELOG.md` entry first (`-Force` redeploys anyway). Deploy outside
lessons where possible: students reconnect automatically and keep their boards,
but there's a short pause.

**Rollback**: copy a backup folder back over `C:\inetpub\WhitePad` (with
`app_offline.htm` in place while copying), keeping `appsettings.Production.json`.

## 5. Check it works

- `https://whitepad.<school domain>/health` shows `ok` and the version.
- `/status` shows rooms and connections (totals only).
- Open `/check` on a school iPad on the school Wi-Fi: it tests reachability,
  WebSockets and round-trip time, and can copy a report for IT.
- Start a room on a teacher laptop and join from an iPad (Safari and the app).

If it doesn't start, look in Event Viewer (Application log, source
"IIS AspNetCore Module V2"). For more detail, temporarily set
`stdoutLogEnabled="true"` in the site's `web.config` (and a `logs` folder the
gMSA can write to); turn it off again afterwards.

## 6. Settings (`appsettings.Production.json` on the server)

| Setting | Default | Meaning |
|---------|---------|---------|
| `PublicHostname` | | Host name put in join links and QR codes |
| `AllowedHosts`, `AllowedOrigins` | | The host name (written by the site script) |
| `Room:StateFile` | `data/rooms.json` | Saved rooms; the site script points it at `C:\ProgramData\WhitePad\rooms.json` |
| `Room:StaffCode` | empty | Only used for Standalone deployments with sign-in off |
| `DataProtection:KeysPath` | | Folder for the keys that encrypt sign-in cookies (encrypted with DPAPI on Windows). Without it everyone is signed out whenever the app restarts |
| `Auth:Mode` | `Entra` | Required for School. Standalone also supports `None` and, in Development only, `Dev` |
| `Auth:TeacherRole` | `Teacher` | The Entra app role that may start rooms |
| `Auth:AllowAnonymousStudents` | `false` | Required for School |
| `Auth:AppTokenDays` | `30` | How long the iPad app stays signed in before asking again (1 to 365 days) |
| `AzureAd:TenantId`, `AzureAd:ClientId` | | From the Entra app registration (section 7) |
| `SchoolData:Enabled` | `false` | Class lists and other school data features (Stage 11, not built yet: leave off; see section 8) |

After editing, recycle the app pool (or save `web.config` unchanged) so WhitePad
reads the new settings.

## 7. Switching on school sign-in

1. An Entra admin registers the app (once):

   ```powershell
   .\tools\New-EntraAppRegistration.ps1 -HostName whitepad.<school domain>
   ```

   It creates a single-tenant app that signs in with an ID token only (no
   secret to rotate), with **Teacher** and **Student** app roles and "user
   assignment required" on, and prints the tenant id and client id.
2. In Entra > Enterprise applications > WhitePad > Users and groups, assign the
   staff group the **Teacher** role and the pupils group the **Student** role.
3. On the server, in `appsettings.Production.json`, set `Auth:Mode` to `Entra`
   and fill in `AzureAd:TenantId` and `AzureAd:ClientId`. Recycle the app pool.

What changes:

- **Teachers** are signed in when they open WhitePad (silently if they're
  already signed in to Microsoft; otherwise they're offered a sign-in button).
  Only accounts with the Teacher role can start rooms, and the staff code is no
  longer used. A room can only be reopened by the account that started it.
  Sign out is in the More menu.
- **Students** on the web are signed in silently when possible and join under
  their account name, with no name to type. If silent sign-in isn't possible
  tap "Sign in with school account".
- **The iPad app** (0.8.0+) uses Apple's sign-in sheet and keeps the resulting
  WhitePad token in the device Keychain for `Auth:AppTokenDays` (default 30).
  The app always has pupil permissions, including for accounts with the
  Teacher role. Use the web dashboard for teaching. After updating the server
  to 0.22.0 or later, previous app tokens require a new sign-in.

## 8. School data: class lists and the class picker (Stage 11, not built yet)

The planned school data features read the school's iSAMS data: the hourly
copy that KSC Insights already reads. They include:

- the teacher picking their class (or starting the current lesson in one tap);
- a tile for every pupil in the class, showing who hasn't joined;
- real names in tiles and downloads;
- only the class being able to join;
- co-teachers and a random pupil picker.

The full list and design are in `docs/WhitePad Project Plan.md`, Stage 11.

**None of this is built yet.** WhitePad has no database connection setting and
no code that reads iSAMS. `SchoolData:Enabled` only shows these features as
available instead of greyed out, so leave it `false` until a release says
Stage 11 is in it. This section lists what IT will need to set up then, so it
can be planned now.

### Before Stage 11 can be switched on

1. **School sign-in is on** (section 7). The signed-in account's email is what
   links a teacher or pupil to their iSAMS record.
2. **WhitePad can reach the iSAMS copy.** The WhitePad server must be able to
   reach the database server that holds the copy, on its SQL Server port
   (1433 unless changed). Check any firewall between them.
3. **A read-only login for WhitePad**, granted by whoever owns that database:
   read access (SELECT) on the tables and views below only, with no write
   rights. Two ways:
   - **The app pool's gMSA (preferred):** WhitePad connects as its own Windows
     account, so there is no password to store or rotate. Create a SQL Server
     login for the gMSA (`SCHOOL\gmsa-whitepad$`) and a database user with the
     grants below.
   - **A SQL login:** its password then goes only in `appsettings.Production.json`
     on the server (never in the repository) and needs rotating like any other.
4. **The emails match.** Spot-check that staff and pupil email addresses in
   iSAMS are the same as their Microsoft sign-in names. A pupil whose emails
   differ would show as missing even after joining.
5. **Check whether cover is included.** The plan lets cover teachers see a class
   if the iSAMS copy includes cover. Find out whether it does.

### What WhitePad will read

Read only, fewest columns, nothing copied to disk beyond what a live room
needs (pupil names in the saved rooms file are protected like the tokens
already in it):

| Data | Used for |
|------|----------|
| `isams.Staff` | Signed-in email → staff code; who counts as teaching staff (can start rooms) |
| `isq.TeachingSet`, `isq.Subject` | The teacher's classes (set code, subject, year) |
| `isq.SetPupil`, `isq.Pupil` | Class lists: school ID, preferred name, surname, email, year, form |
| `isams.PupilPeriod`, `isams.TimetableTeacher` | Classes shared by two teachers |
| `dbo.vw_PersonTimetable`, `dbo.vw_TimetableWeeks` | The lesson being taught now: period, times, room, Week A/B |

Not read: learning-support records, registers, or anything about pupils
outside their name, email, year, form and classes. Nothing is written back
to iSAMS.

### When it is built

The release will add the connection setting to the table in section 6. Put
the connection string in `appsettings.Production.json`, set `SchoolData:Enabled`
to `true` and recycle the app pool. If the data can't be reached, WhitePad
carries on as now: typed room names and joining by link still work.

## Managed iPads and revocation

Before deploying the app, set `AllowedServers` in managed app configuration
to an array of exact HTTPS origins. Include any nonstandard port. For example,

```xml
<dict>
  <key>AllowedServers</key>
  <array><string>https://whitepad.example.sch.uk</string></array>
</dict>
```

The list replaces the unmanaged default (`https://whiteboard.mrhall.dev`).
An empty list permits no servers. Use a trusted certificate and the final
origin, without a redirect. Test both a pasted link and a `whitepad://join`
link. Sign out on the join screen or through More on the board. If the server
cannot be reached, local sign-out still takes effect and the app warns that
server revocation was not confirmed.

For a lost device or disabled account, run the following on the IIS server
as an administrator. Supply `-DataPath` if the room data directory differs
from `C:\ProgramData\WhitePad`. Review the type and creation time before
removing a session. If unsure which iPad was lost, revoke all relevant
sign-ins for that account individually. Entra changes do not revoke existing
WhitePad tokens automatically.

```powershell
.\tools\Revoke-WhitePadSession.ps1 -Username pupil@example.org | Format-List
.\tools\Revoke-WhitePadSession.ps1 -SessionId <id-from-list> -WhatIf
.\tools\Revoke-WhitePadSession.ps1 -SessionId <id-from-list>
```

Check that the session disappears from the list, its board disconnects and
the app requests sign-in on the next join. No app pool recycle is needed.

## Browser access and upgrades

Upgrade between lessons. Previous cookies and unscoped browser boards cannot
be restored. Browser sign-ins have a fixed 12-hour maximum. The teacher role
is evaluated from the new identity at sign-in. A directory change by itself
does not immediately invalidate existing WhitePad sessions.

Keep the `sessions` folder beside the room state file private and persistent.
It holds a record for each sign-in, including account ID, username and expiry.
Sign-out removes that browser session and terminates its live connections.
Removing an individual record on the server also disconnects its sockets
within the next five-second check. Expired records are cleaned up hourly.
Do not restore old sign-in records from backups.

## Trying sign-in without Entra

- **Development**: run the server with `Auth__Mode=Dev`
  (`ASPNETCORE_ENVIRONMENT=Development`, as `dotnet run` uses). "Sign in" then
  opens a development page where you pick a name and whether you're a teacher.
  The browser end-to-end tests use this.
- **A test tenant**: register the app in a test Microsoft 365 tenant with
  `New-EntraAppRegistration.ps1 -HostName <test host>`, then run the Docker image with
  `-e Auth__Mode=Entra -e AzureAd__TenantId=... -e AzureAd__ClientId=...
  -e DataProtection__KeysPath=/app/data/keys`. The school's IT won't register
  an app that runs on a personal server, so use a tenant you control.
