# WhitePad - Live Mini-Whiteboards Web App

WhitePad is a real-time classroom whiteboard system: a digital replacement for
mini-whiteboards. Students join on school iPads (in Safari or the native iPad
app) and write with an Apple Pencil; the teacher sees every board live and
controls the lesson.

**Live test server**: https://whiteboard.mrhall.dev

## Current Status

- Stages 0–3: complete
- Stage 4 (iPad hardening and testing): code complete, **real-iPad test session pending**

Versions: server and web app **0.6.0** (`VERSION`), iPad app **0.1.0**. Both
are shown on screen; see [Versioning](#versioning).

### Stage 4 work shipped

Joining and classroom control
- Teacher dashboard shows a join QR code and link; students scan and land on the canvas
- Classroom lock: teacher can freeze editing (all or per student), which also applies to late joiners and survives teacher refreshes
- Question mode: teacher pushes a question; students mark themselves answered

Drawing quality
- Smooth curved strokes, with Apple Pencil pressure changing line width, rendered the same way on the web, the iPad app and the teacher tiles
- Sharp ink on Retina iPads (canvas drawn at full device resolution)
- Palm rejection: one drawing touch at a time, the Pencil always wins, fingers stop drawing once the Pencil is used (iPad app); single active pointer, stylus-first (Safari)
- iPad app uses the Pencil's full input rate and predicted touches, so fast writing stays smooth and the ink keeps up with the tip

Reliability
- Browser students who drop off and come back (reconnect or refresh) resume as the same student with their board intact; the board is kept in the browser, so even a refresh or reopened tab brings it back
- Teacher refresh restores every student's board
- iPad app reconnects automatically after Wi-Fi drops or being backgrounded, and replays the board to the teacher
- Thread-safe server room state; kicked students are really removed
- Rooms survive a server restart or container update: everyone reconnects to the same room, boards and lock state come back

Deployment and housekeeping
- Docker image built and pushed to GHCR on every push to `main`, running on an Unraid server behind Cloudflare (no certificate warnings on iPads)
- Version numbers on the teacher screens, student page and iPad app
- Server status page (`/status`) and a Docker health check (`/health`)
- Connection check page (`/check`) for students, teachers and IT: server reachable, WebSockets allowed, round-trip time, with a report to copy
- Drawing screen with the page front and centre: a slim tool rail that fades while drawing, eight paper colours (including visual-stress tints), left-handed layout, Apple Pencil double-tap and squeeze
- Teacher dashboard with the boards front and centre: one top bar for every control, tiles in three sizes, sort and confidence filter, a large view to step through the class, a join screen for the projector, hide names for projecting, and downloads (one board as a PNG, or all boards as a zip)
- School sign-in with Microsoft (Entra ID) on the web and in the iPad app, and an IIS deployment kit that requires school sign-in (`docs/DEPLOY-IIS.md`)
- Automated tests: backend, frontend unit, browser end-to-end, iPad unit (Linux + iPad simulator) and iPad-vs-real-server networking tests, all in CI

## Stack

- Backend: ASP.NET Core 10 + SignalR
- Frontend: React 18 + TypeScript + Vite
- Native iPad: Swift / SwiftUI with a UIKit touch layer for Apple Pencil input
- Drawing: normalised 0–1 coordinates with per-point pressure; dual-canvas (background layer + ink layer)
- Deployment: Docker → GHCR → Unraid → Cloudflare (testing); IIS on the school's Windows server (`docs/DEPLOY-IIS.md`)

## Implemented Features

- Room creation; student join via QR code or link + token, with custom names
- Live teacher grid of student boards
- Tools: pen, eraser, line, rectangle, circle, arrow, L-axes, cross-axes
- 12 colours, 5 thicknesses, Apple Pencil pressure
- Backgrounds: none, dotted, lined, square grid; eight paper colours (white, buff and visual-stress tints)
- Undo/redo (Ctrl+Z/Y), clear board (student and teacher, individual or all)
- Confidence traffic lights; the teacher sees counts and can show only one level
- Download a student's board as a PNG, or every board as a zip, named after the student and the time
- Classroom lock, kick, per-student clear
- New join code: stops an old QR code or link working, students already in the room stay
- Question mode
- Native iPad app with the same tools, a floating tool palette and an edge-to-edge canvas

## Quick Start

### Prerequisites

- .NET 10 SDK
- Node.js 20+

### Dev run (fast iteration)

Terminal 1:
```bash
cd src/WhitePad.Server
dotnet run
```

Terminal 2:
```bash
cd src/WhitePad.Web
npm install
npm run dev
```

### Production-like run

```bash
cd src/WhitePad.Web
npm run build          # outputs to ../WhitePad.Server/wwwroot

cd ../WhitePad.Server
dotnet run
```

Open:
- Teacher: `https://localhost:5001/teacher`
- Student: scan the QR code or open the join link shown on the teacher dashboard

### Docker

```bash
docker build -t whitepad .
docker run -p 8080:8080 -e KnownProxies__0=192.0.2.10 -e PublicHostname=your.host.name \
  -e Room__StaffCode=choose-a-code \
  -v /path/to/appdata/whitepad:/app/data whitepad
```

The container serves HTTP on port 8080 (put HTTPS in front of it, e.g. a
Cloudflare tunnel). Before upgrading, replace the example `KnownProxies__0`
with the immediate reverse proxy IP. Have the proxy overwrite forwarded headers
including `X-Forwarded-Proto: https` and restrict container access to that proxy.
The Standalone image rejects plain HTTP except for `/health`. `PublicHostname` is the address put in join links and QR
codes. `Room__StaffCode` (optional, recommended on a public server) is the code
teachers type to create a room. `SchoolData__Enabled` (off by default) is for the school server:
class lists and other planned features. Rooms are saved in `/app/data` (mount a volume there) so a restart or
update doesn't end lessons: teachers and students reconnect to the same room
and boards come back. GitHub Actions (`docker.yml`) pushes `ghcr.io/mrhallksc/whitepad`
tagged `latest` and with the version (e.g. `:0.7.0`) on every push to `main`;
pull requests build the image and check it starts healthy.

School sign-in is off by default. To try it against a test Microsoft 365 tenant,
add `-e Auth__Mode=Entra -e AzureAd__TenantId=... -e AzureAd__ClientId=...
-e DataProtection__KeysPath=/app/data/keys` (details in `docs/DEPLOY-IIS.md`).

### School server (IIS)

School IIS requires Entra for staff and pupils. Follow [the deployment
guide](docs/DEPLOY-IIS.md) for registration, publishing, managed iPad settings
and individual session revocation. App 0.8.0 defaults to the Unraid test server.
Configure `AllowedServers` before distributing it at school. Upgrade between
lessons because old sign-ins and unscoped saved browser work will not carry over.

### Health and status

The image has a health check (`/health`), so Docker/Unraid show it as healthy
or unhealthy. `/status` (or Server status on the teacher start page and More menu)
shows rooms, connected teachers and students, messages per second and memory.
`/check` tests a device's connection (open it on a school iPad to see whether the
network blocks WebSockets) and can copy a report for IT.

### iPad app

Open `src/WhitePad.iPad/WhitePad.iPad.xcodeproj` in Xcode. Design notes are in
`src/WhitePad.iPad/docs/`.

## Testing

| Suite | Command |
|-------|---------|
| Backend | `dotnet test tests/WhitePad.Server.Tests/WhitePad.Server.Tests.csproj` |
| Frontend unit (Vitest) | `cd src/WhitePad.Web && npm test` |
| Browser end-to-end (Playwright: reconnects, refreshes, grace period, sign-in) | `cd tests/WhitePad.E2E && npm test` (see its README; nightly in CI) |
| iPad app, non-UI code (works on Linux, Swift 6.1+) | `cd src/WhitePad.iPad && swift test` |
| iPad hub client vs real server with simulated Wi-Fi drops | `cd src/WhitePad.iPad && node IntegrationTests/harness.mjs` (macOS; runs in CI) |
| Load test (simulated classrooms drawing at once) | `cd tests/WhitePad.Load && npm test` (results in its README; nightly in CI) |
| Everything on Windows | `./scripts/run-tests.ps1` (add `-E2E` for browser tests) |

CI also builds and tests the iPad app on an iPad simulator.

Manual checks: `docs/stage4-regression-test-matrix.md`. Full guide: `docs/TESTING-README.md`.

## Versioning

Two version numbers, not kept in sync:

- Server + web app: `VERSION`, changes in `CHANGELOG.md`
- iPad app: `MARKETING_VERSION` in the Xcode project, changes in `src/WhitePad.iPad/CHANGELOG.md`

PATCH (0.5.0 → 0.5.1) for fixes and small tweaks, MINOR (0.5.1 → 0.6.0) for
new features; 1.0.0 is reserved for the school pilot. Every PR that changes an
app bumps its version, which CI checks. Details in `CLAUDE.md`.

## Next Priorities

1. **Real-iPad test session** over Wi-Fi against the live server: QR join, all tools with the Pencil, pressure, palm rejection, Wi-Fi drops, backgrounding, lock, teacher refresh (Safari and the iPad app).
2. Fix whatever that session finds, then touch-friendly toolbar and landscape layout tweaks.
3. Rest of Stage 5: rename tiles (typed answers, Pens down and Show to class are done).

## Documentation

- `docs/WhitePad Project Plan.md`: full project plan and staged roadmap
- `docs/DEPLOY-IIS.md`: deploying on the school's IIS server and switching on school sign-in
- `docs/TESTING-README.md`: automated and manual testing guide
- `docs/stage4-regression-test-matrix.md`: Stage 4 manual regression checklist
- `docs/stage0-architecture.md`: architecture and deployment models
- `docs/stage0-message-contracts.md`: SignalR message contracts
- `docs/stage0-wireframes.md`: UI wireframes
- `docs/stage0-repo-structure.md`: repository structure plan
- `docs/stage1-completion.md`, `docs/stage2-completion.md`, `docs/stage3-completion.md`: stage completion reports
- `docs/stage3-implementation-plan.md`: Stage 3 implementation plan (historical)
- `docs/confidence-traffic-light-feature.md`: confidence feature design
- `docs/simplification-improvements-review.md`: simplification recommendations and status
- `docs/handover-2026-05-20.md`: May 2026 handover (join flow simplification, native iPad parity)
- `src/WhitePad.iPad/docs/`: native iPad app design notes

Last updated: 2026-12-13
