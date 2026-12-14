<!-- A copy of CLAUDE.md for other coding agents (Codex and others read AGENTS.md). Keep the two the same. -->
# WhitePad - Real-Time Collaborative Whiteboard

## Project Overview

WhitePad is a web-based collaborative whiteboard system for classroom use. Students use iPads with Apple Pencil to draw/write answers, and teachers see live thumbnails of all student work on their dashboard.

**Primary Use Case**: Replace physical mini-whiteboards in classrooms with digital solution using school iPads.

**Technology Stack**:
- **Backend**: ASP.NET Core 10 (.NET 10 LTS) with SignalR for real-time communication
- **Frontend**: React 18 with TypeScript, built with Vite
- **Native iPad app**: Swift/SwiftUI (`src/WhitePad.iPad/`) with a hand-written SignalR client
- **Deployment**: Docker image (GHCR) on an Unraid server behind Cloudflare for testing (https://whiteboard.mrhall.dev); at school, IIS on a Windows server (`docs/DEPLOY-IIS.md`)

---

## Current status (14 December 2026)

Server and web **0.27.0** and native iPad **0.10.0** are in the repository
(server/web **0.26.0** is live on Unraid through Cloudflare with a staff code
and typed student names). Real iPad testing and school deployment are pending.

The [0.22.0 ten-class test](tests/WhitePad.Load/README.md#expected-load-for-ten-full-classes)
delivered all 124,981 batches from 280 pupils to ten teacher connections
in a 30-second measurement window. The server averaged 0.90 CPU cores and
peaked at 174 MiB RSS. Local delivery took 2 ms at the 95th percentile.
Classroom Wi-Fi and screen rendering still need testing.

0.23.0–0.24.0 / iPad 0.8.1–0.8.2 complete the full security and performance
audit (`docs/security-performance-review-2026-12-14.md`): web rendering
optimizations (rAF-coalesced incremental tile drawing, binary-search
typed-answer wrapping, ref-based eraser/shape previews, `conn.send` for
drawing), web board memory caps and 12-hour session token TTL, upgraded web
toolchain (Vite 8 / Vitest 5 / React Router 7, 0 npm vulnerabilities, Node 22),
iPad 120Hz drawing optimizations (in-memory Keychain cache with `WhenUnlocked`
accessibility, isolated live surface + offscreen Retina committed-ink bitmap,
batched paper/stroke paths, isolated `SpotlightBoardStore`, picture ID/response
validation, single-pass SignalR JSON codecs, safe deep-link handling), and
server/Docker hardening (O(1) connection index, throttled drawing `LastActivityAt`
persistence writes, per-account seat takeover with `Replaced` handling, Entra
`OnSigningOut` revocation, app sign-in rate/code/session bounds, startup
picture disk index, atomic session writes with resilient cleanup, and non-root
Docker runtime as UID `1654`).

Stages 0–3 are complete (drawing tools, shapes, axes, backgrounds, colours and
thicknesses, eraser, undo/redo, clear, confidence traffic lights, lock/kick,
teacher clear controls). Stage 4 has shipped:

- QR code / link join; students land straight on the canvas (no waiting room)
- New join code (old QR/link stop working; students already in the room stay)
- Classroom lock (all or per student); applies to late joiners and survives teacher refreshes
- Question mode (teacher pushes a question; students mark answered)
- Smooth strokes with Apple Pencil pressure, identical in web, iPad app and teacher tiles
  (`shared/utils/strokeRenderer.ts` and `StrokeGeometry.swift` implement the same geometry)
- Full-resolution canvas on Retina iPads
- Palm rejection: single active pointer in Safari; in the iPad app one drawing touch,
  the Pencil wins, fingers ignored once the Pencil is used (`TouchArbiter.swift`)
- Reconnects: students resume as themselves after drops/refreshes; teacher refresh
  restores every board; the iPad app reconnects and replays its board
- Rooms survive server restarts (saved to `Room:StateFile`, `data/rooms.json`; board pictures in `data/pictures/`)
- Web students keep their board through a refresh (saved in the browser, `student/boardStore.ts`)
- Optional staff code to create rooms (`Room:StaffCode`)
- Docker deployment behind Cloudflare (trusted certificate, no LAN/cert setup needed)
- Version numbers on teacher screens, student page and iPad app
- Server status page (`/status`, totals only) and Docker health check (`/health`)
- Connection check page (`/check`): reachability, WebSockets, round-trip time, report for IT
- Student drawing screen redesign (web and iPad): floating tool rail (no longer fades while drawing: 0.25.0 / iPad 0.9.0),
  eight paper colours (visual-stress tints), left-handed layout, Pencil double-tap/squeeze.
  The iPad app's CI saves simulator screenshots of it (`ipad-screenshots` artifact,
  `WHITEPAD_DEMO` in `App/DemoMode.swift`)
- Teacher dashboard redesign: one top bar, Boards / Join switch, tiles in three sizes
  with sort and confidence filter, large view (← →), hide names, board downloads
  (PNG per student, zip of all, made in the browser: `teacher/boardDownloads.ts`,
  `shared/zip.ts`). Planned school features (Stage 11) show greyed out until
  `SchoolData:Enabled` is on and they are built (`shared/serverSettings.ts`)
- School sign-in (Microsoft Entra ID, Stage 10) is required for School and optional on Standalone.
  `Auth:Mode` None (Standalone default) /
  Entra / Dev (development stand-in, refused outside Development). Teachers need the
  `Auth:TeacherRole` app role to start rooms (staff code then unused) and to reopen their
  room (`Room.OwnerId`); signed-in students join under their account name; anonymous
  students allowed only when configured on Standalone. School requires Entra. Server: `Auth/`; web: `shared/account.ts`
- iPad app sign-in (app 0.3.0): the server's sign-in page in Apple's sign-in sheet
  (`/auth/app/start`, PKCE), swapped for a 30-day app token (`/auth/app/token`,
  `Auth/AppSignIn.cs`) kept in the keychain and sent as a bearer header to the hub.
  App 0.8.0 requires approved HTTPS origins (managed AllowedServers or the
  Unraid default). Server 0.22.0 limits app sessions to pupil access. Sign out
  from More or join, or revoke via tools/Revoke-WhitePadSession.ps1.
  Only when the server has sign-in on; otherwise the typed-name join as before.
  iPad: `Models/SchoolSignIn.swift`, `Features/Join/JoinScreenModel.swift`
- IIS deployment kit for the school server: `tools/New-WhitePadSite.ps1`,
  `tools/Publish-WhitePad.ps1`, `tools/New-EntraAppRegistration.ps1`, `docs/DEPLOY-IIS.md`
- Stage 5 (server 0.16.0, iPad app 0.4.0): typed answers (`SetInputMode`, `SendText` →
  `ReceiveText`; the text is replayed like the board, never stored; tiles draw it with
  `boardRender.drawTypedAnswer`) and Pens down (`SetFreeze` → `RoomFrozen`, kept in
  `RoomSettings.IsFrozen`, enforced on the student devices like lock). Answers stay
  readable when locked or pens down (teachers cold-call students to explain them).
  Optional countdown before Pens down, 10 seconds to 5 minutes, shown as a timer
  (`countdownSeconds`, up to 600; picked from the Pens down button's menu and remembered,
  `dashboardPrefs`; counted on each device from the seconds sent:
  `shared/pensDown.ts`, `StudentRoomSession.applyPensDown`)
- Show to class (server 0.17.0, iPad app 0.5.0): the teacher shows one student's board,
  live, on every student's screen (`SetSpotlight` → `SpotlightChanged`, kept in
  `Room.SpotlightStudentId`; name hidden unless the teacher shows it). No board on the
  server: the shown student replays, and their board messages are also sent to the other
  students while shown (`RequestSpotlightBoard` after a join/reconnect). Web:
  `student/hooks/useSpotlight.ts`; iPad: `Models/SpotlightBoard.swift`,
  `Features/Whiteboard/SpotlightView.swift` (boards drawn by `BoardDrawing.swift`)
- iPad join screens redesigned (app 0.5.0): paste the link (Paste button), then name or
  school sign-in on one card; demo scenes `join` / `join-name` for CI screenshots
- Next question and board pictures (server 0.18.0, iPad app 0.6.0): `UpdateQuestion`
  (question, picture, `startFresh`: clears every board, resets answered and confidence,
  ends Show to class and Pens down; locks stay). The teacher's picture (diagram, graph,
  screenshot) goes behind every student's ink. Pictures are the one board item the
  server holds: uploaded by the dashboard (`POST /api/rooms/{id}/pictures`,
  `X-Teacher-Token` header), served at `/api/pictures/{id}`, the room's current one plus
  a draft, saved in `pictures/` beside the rooms file (`Services/BoardPictureStore.cs`,
  `BoardPictureEndpoints.cs`). Placed in normalised board coordinates (fitted in a 4:3
  board) so ink lines up on every screen; drawn under the ink, the eraser leaves it.
  Web: `shared/boardPicture.ts`; iPad: `BoardPicture` (`HubMessages.swift`),
  `BoardDrawing.swift`; demo scenes `picture` / `timer`
- Board shapes (server 0.19.0, iPad app 0.7.0): each board keeps the shape (width / height)
  of the screen it was started on; the device sends it (`SetBoardAspect` →
  `BoardAspectChanged`, kept in `Student.BoardAspect`, in `ParticipantJoined` and
  `SpotlightChanged`). Tiles, the large view, downloads and Show to class draw each board
  at its own shape (4:3 if unknown: older apps), with plain margins. Turning an iPad round
  mid-answer fits the board onto the new screen instead of stretching it; an empty board
  takes the screen's shape. Pictures are fitted to each board's shape. Web:
  `shared/boardShape.ts`; iPad: `BoardShape` (`HubMessages.swift`),
  `StudentRoomSession.updateBoardShape`
- Whole-stroke eraser and pen size on the pen (server 0.25.0, iPad app 0.9.0): the eraser
  takes off any stroke or shape it touches, whole (checked in board pixels/points along
  the eraser's path: `student/eraserHitTest.ts`, `EraserHitTest.swift`); tap the eraser in
  use for "Just where I rub" (the old rub-out eraser). Each erased item is sent as
  `UndoStroke` (no new hub messages). Undo steps are additions or erases, and undoing an
  erase puts items back where they were (`student/boardHistory.ts`, `BoardHistory.swift`;
  the web saves the steps with the board); the teacher's copy is resent, or replayed when
  a later rub-out would otherwise be lost. Tap the pen in use for its size (also in Shapes);
  the colour button has colours only
- Clear board on the tool rail and board images (server 0.26.0, iPad app 0.10.0): a bin
  under Undo/Redo, asking first. More > Download image (web: PNG of the background and
  ink canvases, or the typed answer) / Save Image to Photos (iPad: `BoardImageSaver.swift`,
  add-only photo permission)
- Reopen a room after closing the dashboard tab (server 0.27.0): the teacher token and room
  details are kept in the browser's localStorage (`teacher/teacherTokenStore.ts`), listed on the
  start page as "Your rooms" with Reopen, forgotten after 12 hours without the dashboard open or on
  Leave room. The same room in a second tab takes over and the first steps aside
  (`BroadcastChannel` in `teacher/TeacherApp.tsx`)

**Next**: deploy to the school server (IIS) and switch on Entra sign-in there; school data, e.g. class picker and class lists (Stage 11, needs the school
server); real-iPad test session; rest of Stage 5 (rename tiles).

### Running the application

```bash
# Terminal 1 - Backend
cd src/WhitePad.Server
dotnet run                 # https://localhost:5001

# Terminal 2 - Frontend (development)
cd src/WhitePad.Web
npm install
npm run dev                # http://localhost:5173 (proxies /hub to the backend)
```

Production-like: `cd src/WhitePad.Web && npm run build` (outputs to
`../WhitePad.Server/wwwroot/`), then `dotnet run` in `src/WhitePad.Server`.

Docker: `docker build -t whitepad .` then
`docker run -p 8080:8080 -e KnownProxies__0=<proxy-ip> -e PublicHostname=<host> -e Room__StaffCode=<code> -v <dir>:/app/data whitepad`.
`PublicHostname` goes into join links/QR codes; `Room__StaffCode` (optional) is needed to
create rooms; `/app/data` holds saved rooms.
Merges to `main` push `ghcr.io/mrhallksc/whitepad:latest` and `:<version>`.

---

## Architecture Summary

### Communication flow
1. **Teacher creates room** (`CreateRoomWithCode`; needs the staff code if `Room:StaffCode`
   is set, wrong codes limited per IP by `StaffCodeGuard`; with `Auth:Mode` on, a signed-in
   account with the teacher role instead) → server generates roomId, joinToken and a teacher token
   (kept by the dashboard; teacher-only hub methods require the active teacher connection)
2. **Student joins** → validates join token, gets a private student session token,
   joins SignalR group `room:{roomId}:students`
3. **Student draws** → points batched every 50ms → `SendStrokeBatch` / `SendShape`
4. **Server broadcasts** → to `room:{roomId}:teacher`. During Show to class the selected board also goes to the other students.
5. **Teacher receives** → updates that student's board state and redraws the tile

### Key patterns

**No board state on the server**: boards live on student devices. When the teacher
(re)joins, the server sends `ResyncRequested` and every student replays their board;
a resuming student replays too. Don't add server-side stroke storage casually: the
resync design depends on students being the source of truth. The web student page
also keeps its board in localStorage (`student/boardStore.ts`, one per account and room, a day at
most), so a refresh restores it before replaying.

**Resume tokens**: students keep their session token (browser storage / iPad app) and
call `ResumeStudentSession` after a drop or refresh (signed-in students must also match
the saved account ID, and a new join code doesn't lock them out); a dropped student keeps their
place for `Room:StudentDisconnectGraceSeconds` (60s), then is removed (and rejoins
automatically if they come back).

**Persistence**: `RoomPersistenceService` saves rooms (tokens, students, lock state,
question) a couple of seconds after changes and on shutdown, and restores them before
the server takes connections. Restored students start offline; ones who don't return
within `Room:RestoreGraceSeconds` (300s) are removed. The file holds tokens: owner-only,
never published or copied into images.

**Normalised coordinates**: points are `{x: 0-1, y: 0-1, pressure: 0-1}`, converted to
pixels when rendering, so boards render correctly at any size. Fractions of the board, so
the board's shape travels with it (`shared/boardShape.ts`): never draw a board stretched
to another shape.

**Thread safety**: rooms in a `ConcurrentDictionary`; a room's `Participants` list is only
changed under `room.SyncRoot` and read via `SnapshotParticipants()` / `FindParticipant()`.

**Rooms expire** after `Room:ExpirationHours` (12h) without activity (`RoomExpirationService`).
Hub calls are rate limited per connection (`RateLimitingHubFilter`), then counted
for the status page (`Monitoring/MetricsHubFilter`, `ServerMetrics`).

---

## Project Structure

```
src/WhitePad.Server/          ASP.NET Core + SignalR
  Program.cs                  setup (SignalR, CORS, forwarded headers, hosted services, sign-in)
  Auth/                       school sign-in (off by default): AuthSettings (Auth:Mode), AuthSetup
                              (Entra via Microsoft.Identity.Web, Dev stand-in, /api/me, /auth/*), SignedInUser,
                              AppSignIn (iPad app tokens)
  Hubs/WhiteboardHub.cs       all hub methods (rooms, joining/resume, strokes, teacher controls)
  Hubs/IWhiteboardClient.cs   strongly-typed client events
  Services/                   InMemoryRoomStateManager, RoomPersistenceService + RoomStore,
                              RoomExpirationService, TokenGenerator, rate limiting
  Monitoring/                 /health, /api/status (ServerStatus), ServerMetrics, Docker health check
  Models/                     Room, Student, StrokeBatch, Shape, Messages/*
src/WhitePad.Web/src/         React + TypeScript (Vite)
  teacher/                    RoomCreatePage, RoomDashboard (top bar, boards, JoinView, FocusView),
                              StudentTile, BoardCanvas + boardRender (draws a board at any size),
                              boardDownloads, dashboardPrefs, Menu,
                              hooks/useTeacherRoomConnection (board state, reconnect), teacherTokenStore
  student/                    StudentApp (join/resume), JoinPage, DrawingPage, Toolbar, hooks/
  status/                     /status page (server totals)
  check/                      /check connection check page (connectionChecks.ts holds the logic)
  shared/                     hubContract (method/event names), types, strokeRenderer,
                              shapeRenderer, strokeBatching, ConnectionBanner, version,
                              serverSettings (/api/room-settings), account (/api/me, sign-in links)
  services/signalr.ts         connection factory (retries forever)
src/WhitePad.iPad/            native iPad app (Xcode project + SwiftPM package for Linux tests)
  WhitePad.iPad/Models/       session, stroke recorder, StrokeGeometry, TouchArbiter, replay
  WhitePad.iPad/Services/     WhiteboardHubClient (SignalR over WebSocket)
  WhitePad.iPad/Features/     Join screens, NativeWhiteboardView, DrawingInputView (UIKit touches)
  docs/                       iPad app design notes
tests/                        WhitePad.Server.Tests (xUnit), WhitePad.E2E (Playwright)
tools/                        IIS site, publish and Entra registration scripts (docs/DEPLOY-IIS.md)
```

When adding a Swift file to the iPad app, register it in `project.pbxproj` (unique IDs)
and, if it has no UI, in `Package.swift`'s `appSources`.

---

## React Patterns and Lessons Learned

### ✅ DO

1. **Stable Callback References**:
```typescript
const handleJoined = useCallback((id: string, name: string) => {
  setStudentId(id);
  setDisplayName(name);
}, []); // Empty deps, stable reference
```

2. **useRef for Cleanup**:
```typescript
const connectionRef = useRef<HubConnection | null>(null);

useEffect(() => {
  const conn = createConnection();
  connectionRef.current = conn; // Store in ref
  return () => {
    if (connectionRef.current) {
      connectionRef.current.stop(); // Use ref, not closure variable
    }
  };
}, []);
```

3. **Duplicate Action Guards**:
```typescript
const hasJoinedRef = useRef(false);

if (hasJoinedRef.current) return; // Prevent duplicate
hasJoinedRef.current = true;
// ... perform action
```


### ❌ DON'T

1. **Don't use React.StrictMode in development** - Causes intentional double-renders that break connection logic
2. **Don't trust closure variables for cleanup** - Use refs to avoid stale closures
3. **Don't forget beginPath()** - Canvas paths need fresh start for each batch

---

## Documentation

- `AGENTS.md`: a copy of this file for other coding agents; keep the two the same
- `README.md`: status, setup, tests
- `docs/WhitePad Project Plan.md`: full plan and staged roadmap
- `docs/stage0-architecture.md`, `docs/stage0-message-contracts.md`: architecture and SignalR contracts
- `docs/stage4-regression-test-matrix.md`, `docs/TESTING-README.md`: manual and automated testing
- `docs/security-performance-review-2026-12-14.md`: security and performance audit (implemented items and backlog)
- `src/WhitePad.iPad/docs/`: iPad app design
- `CHANGELOG.md`, `src/WhitePad.iPad/CHANGELOG.md`: what changed in each version

---

## Tests

- Backend: `dotnet test tests/WhitePad.Server.Tests/WhitePad.Server.Tests.csproj`
- Frontend: `cd src/WhitePad.Web && npm test`
- Browser end-to-end (reconnects, refreshes, grace period): `cd tests/WhitePad.E2E && npm test`
  (see `tests/WhitePad.E2E/README.md`; runs nightly in CI, not on every push)
- iPad app (non-UI code): `cd src/WhitePad.iPad && swift test` (Swift 6.1+, works on Linux);
  CI also runs the Xcode tests on an iPad simulator (`.github/workflows/ipad.yml`)
- iPad hub client against a real server with simulated Wi-Fi drops:
  `cd src/WhitePad.iPad && node IntegrationTests/harness.mjs` (macOS; on Linux needs a
  libcurl with WebSocket support, so it normally runs in CI only)
- Load test (simulated classrooms drawing at once; latency, CPU, memory):
  `cd tests/WhitePad.Load && npm test` (see its README for results; nightly in CI)
- Windows: `scripts/run-tests.ps1` (add `-E2E` for browser tests)

## Versioning

Two version numbers (semantic versioning, MAJOR.MINOR.PATCH), not kept in sync:

| App | Version lives in | Changelog | Shown on |
|-----|------------------|-----------|----------|
| Server + web app (`src/` except the iPad app, `Dockerfile`) | `VERSION` | `CHANGELOG.md` | Teacher screens (with build commit), student More (⋯) menu and join screen |
| iPad app (`src/WhitePad.iPad/`) | `MARKETING_VERSION` in `WhitePad.iPad.xcodeproj` (every build configuration) | `src/WhitePad.iPad/CHANGELOG.md` | More (⋯) menu and join screen |

Every PR that changes an app must bump that app's version and add a
`## [x.y.z]` section to its changelog; a PR touching both bumps both. CI
checks this (`scripts/check-version.sh`). Changes only to the iPad app's tests,
`IntegrationTests/` or `docs/` don't count as changing the app.

- **PATCH** (0.5.0 → 0.5.1): bug fixes and small tweaks, nothing new to learn.
- **MINOR** (0.5.1 → 0.6.0): new features or noticeable behaviour changes.
- **MAJOR** (0.x → 1.0.0): reserved for the school pilot release; after that,
  changes that break existing rooms, clients or the hub protocol (e.g. the
  iPad app must be updated to keep working).

Docker images are tagged `latest` and with the server version (e.g. `whitepad:0.7.0`).

## Development Tips

1. **Hot Reload**: Frontend auto-reloads on save. Backend requires restart.
2. **Debugging**: Use browser DevTools for frontend, VS Code debugger for backend
3. **SignalR Logging**: Set `Microsoft.AspNetCore.SignalR` to `Debug` in appsettings
4. **HTTPS Certificate**: Trust dev cert with `dotnet dev-certs https --trust`
5. **Multiple Students**: Open multiple incognito tabs for testing

---

## Future Stages

- **Stage 4**: iPad testing with Apple Pencil (code complete, device test pending)
- **Stage 5**: Advanced classroom controls (text mode, Pens down and Show to class done; rename tiles to do)
- **Stage 6**: Ten-class simulation passed. A full lesson, larger simulations and real-device tests are pending.
- **Stage 7-8**: Deployment to the school server
- **Stage 9**: School pilot (version 1.0.0)
- **Stage 10**: Microsoft Entra sign-in implemented. Verification with school accounts is pending.
- **Stage 11**: School data from iSAMS (the copy KSC Insights reads): class picker and
  current lesson, class lists on the dashboard, real names, staff-only rooms, class-only
  joining, paper colour per pupil, co-teachers, random picker, confidence export
- **Stage 12+**: Exports, retention, advanced features

---

## Current Limitations (By Design)

- No drawings stored on the server (boards live on student devices; see Architecture)
- No user accounts unless school sign-in is switched on (`Auth:Mode`): anonymous join via
  link/QR, teacher identified by a room token

---

## Contact / Notes

This is a learning project for school use. The MVP focuses on proving the concept locally before deploying to school infrastructure.

**Design Philosophy**:
- Local-first development
- Feature-complete demo before iPad testing
- Simple, robust architecture
- Progressive enhancement
