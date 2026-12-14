# Changelog

WhitePad uses [semantic versioning](https://semver.org/): MAJOR.MINOR.PATCH.
The version lives in the `VERSION` file and is shown on the teacher screens.
See CLAUDE.md, "Versioning", for when to bump which number.

This file covers the server and web app. From 0.5.1 the iPad app has its own
version number and changelog: `src/WhitePad.iPad/CHANGELOG.md`.

## [0.27.0] - 2026-12-14

- Teachers can reopen a room after closing the dashboard tab (or the
  browser): the start page lists "Your rooms" started in this browser, with
  Reopen, and every student's board comes back as after a refresh. The
  teacher token is now kept in the browser's localStorage instead of the tab's
  sessionStorage (moved across automatically from an open 0.26.0 dashboard),
  and forgotten after 12 hours without the dashboard open, on Leave room, or
  with the × beside the room. With school sign-in on, reopening still needs the
  account that started the room.
- The same room opened in a second tab or window takes over; the first tab
  steps aside ("Open in another tab", with Use it here), so two dashboards don't
  keep taking the room from each other.

## [0.26.0] - 2026-12-14

- Clear board is a bin on the tool rail (under Undo and Redo; it clears the
  typed answer when typing), no longer in the More menu. It still asks first.
- Download image (More menu): saves a PNG of the student's board as it looks
  on their screen (paper, the teacher's picture and the ink, or the typed
  answer), named after the student and the time.

## [0.25.0] - 2026-12-14

- The eraser takes off whole strokes: touch any part of a line and all of
  it goes (a letter written in one go, a box drawn without lifting the pen),
  shapes too, on the student's screen and the teacher's tile. Undo puts back
  everything one sweep took off, where it was. Tap the eraser in use to switch
  to "Just where I rub" (the old eraser, now a fixed 20 px wide). Students'
  choice is kept in the browser (`drawingPrefs`). Web: `student/boardHistory.ts`
  (undo steps that can be erases, saved with the board), `student/eraserHitTest.ts`.
  No new hub messages: an erased stroke is sent as `UndoStroke`, whose limit
  rises to 600 a minute.
- Pen size moves to the pen: tap the pen in use to choose it (also in the
  Shapes panel). The colour button now has colours only.
- The tools no longer fade while drawing (students didn't like it): they stay
  on screen. The "Fade tools while drawing" switch is gone from More.

## [0.24.0] - 2026-12-14

- Run the Docker runtime image as the built-in non-root ASP.NET user
  (`$APP_UID`, UID `1654`) with owner-only `0700` permissions on `/app/data`.
  Existing Docker deployments with a host-mounted `/app/data` volume (e.g.
  Unraid `/mnt/user/appdata/whitepad`) should run `chown -R 1654:1654` on that
  directory once before updating.
- Index saved board pictures on startup so unauthenticated cache misses on
  `/api/pictures/{id}` return immediately without scanning disk.
- Make `SignInSessions` writes atomic (`.tmp` + rename) and isolate per-file
  errors during hourly cleanup so one corrupt or transiently locked file never
  halts expiry of other sessions.
- Bound per-student board state in the browser (200,000 points / 2,000 items,
  reset on Clear), add a 12-hour TTL and automatic pruning to saved student
  session tokens in `localStorage`, and upgrade web dependencies (`react-router-dom`
  7, `vite` 8, `vitest` 5, Node 22) to clear all `npm audit` advisories.

## [0.23.0] - 2026-12-14

- Speed up teacher dashboard and student drawing: coalesce incoming stroke
  batches per animation frame, draw new stroke segments incrementally, skip
  unnecessary offscreen ink layers, batch dotted/lined paper paths, switch
  fire-and-forget drawing updates to `send`, and remove per-move React
  re-renders during erasing and shape dragging.
- Prevent main-thread freezes on long unspaced typed answers (`wrapText` now
  uses binary search with early exit) and reuse a single canvas during zip
  downloads.
- Harden and scale the server: rate-limit `/auth/app/start` and
  `/auth/app/token` with bounded pending codes and per-account iPad session
  caps, enforce one active seat per connection (and per signed-in pupil account
  per room — joining on a second device replaces the earlier device cleanly,
  rotates the session token and clears the tile), revoke sessions on Entra
  front-channel logout (`OnSigningOut`), guard `KickStudent` and
  `JoinRoomAsStudent` with `MembershipGate`, index students by connection ID in
  O(1), throttle drawing `LastActivityAt` persistence writes, and remove
  hot-path allocations in `RateLimitingHubFilter`.

## [0.22.0] - 2026-12-13

- Give iPad sign-ins student permissions only. Sign out or revoke one session
  using the server tools. Existing app tokens require a fresh sign-in.
- Configure approved school HTTPS servers on managed iPads before rolling out
  app 0.8.0. See the IIS deployment guide.

## [0.21.0] - 2026-12-13

- Bind signed-in students and browser boards to their account and room.
  Sign out clears browser work and closes live connections across tabs.
- Recheck role and ownership when opening a dashboard or uploading a picture.
  Opening a replacement dashboard disconnects its predecessor.
- Existing browser cookies and unscoped saved boards are no longer used.
  Upgrade between lessons and sign in again.

## [0.20.0] - 2026-12-13

- Require Entra at school. Keep staff-code testing separate with opt-in code storage.
- Require production HTTPS and restrict proxies and browser hub origins. Set
  `KnownProxies__0` before upgrading a tunnel deployment (see README).
- Limit drawing messages and reduce sensitive logging.

## [0.19.0] - 2026-12-13

### Changed
- Boards are shown at their real shape. Each student's device says what
  shape its board is (newer iPads are wider than 4:3, Safari loses some
  height to its toolbar, an iPad may be portrait), and the tiles, the large
  view, downloads and Show to class draw each board at that shape, with plain
  margins in the tile, instead of stretching it to 4:3. Boards from older iPad
  apps are shown 4:3 as before.
- Turning an iPad round mid-answer no longer stretches the drawing: the
  board keeps its shape and is fitted onto the new screen, with margins. An
  empty board (new, cleared, or after Next question) takes the shape of the
  screen.
- Pictures are fitted to each board's own shape, so they are never
  stretched either.
- Hub: `SetBoardAspect(aspect)` (students), event `BoardAspectChanged`;
  `ParticipantJoined` and `SpotlightChanged` carry `boardAspect`.

## [0.18.0] - 2026-12-13

### Added
- Next question. Once a question (or picture) is out, the top bar's button
  becomes "Next question": type the new question and send it with "Start
  fresh" ticked to clear every board (drawings and typed answers), reset
  answered and confidence (on the devices too), and end Show to class and
  Pens down in one go. Locks stay. Untick it to keep the boards.
- Pictures on every board. Add a picture to a question (choose a file, drag
  one in or paste a screenshot): a diagram, graph or worksheet extract goes
  behind every student's ink, in the same place on every screen, on the
  tiles, the large view, downloads and Show to class. The eraser only removes
  ink. The banner shows a thumbnail, with Edit and Remove. The dashboard
  shrinks the picture (1600 px) before sending it.
- Pens down timer. The arrow beside Pens down offers straight away, 10 or 30
  seconds, 1, 2 or 5 minutes; the choice is remembered. Longer countdowns
  show students a "Time left" timer (m:ss); pens go down when it ends.
- Hub: `UpdateQuestion(roomId, question, pictureId, startFresh)`;
  `QuestionChanged` and the join/resume responses carry the picture id;
  students are sent `ConfidenceChanged` when their confidence is reset.
  `SetFreeze` accepts countdowns up to 600 seconds.
- HTTP: `POST /api/rooms/{roomId}/pictures` (teacher token in the
  `X-Teacher-Token` header; JPEG or PNG, 3 MB at most) and
  `GET /api/pictures/{id}`. The server keeps a room's current picture and one
  draft, in memory and in `pictures/` beside the rooms file (so Docker's
  `/app/data` volume), and deletes replaced or unused ones.

### Changed
- The countdown option moved from the More menu to the Pens down button's
  menu. A saved "10-second countdown" setting carries over.

## [0.17.0] - 2026-12-13

### Added
- Show to class (spotlight). "Show to class" on a tile's menu, or in the large
  view, puts that student's board on every student's screen, live, as they
  keep working (drawing or typed). Students see "Look at this answer"; the
  teacher's banner has "Show name" to add the student's name, and "Stop
  showing". Watching students can't draw or type meanwhile; their own boards
  are untouched. The student being shown sees "Your board is on everyone's
  screen". It survives refreshes, reconnects and server restarts, students who
  join meanwhile see it too, and it ends if the student is removed.
- Hub: `SetSpotlight(roomId, studentId, showName)`, `RequestSpotlightBoard`;
  event `SpotlightChanged`. Join and resume responses carry `spotlight`.
  The server still stores no boards: the shown student's board messages are
  passed on to the other students while it is shown.

### Changed
- `AGENTS.md` brought up to date: it is now a copy of `CLAUDE.md`.

## [0.16.0] - 2026-12-13

### Added
- Typed answers. Students can switch between drawing and typing with the
  "Type your answer" button on the tool rail. The teacher's tile shows the
  typed answer in large text, sized to fit. The answer is kept when switching
  back to drawing, comes back after refreshes and reconnects (it is replayed
  with the board, never stored on the server), and Clear empties it while
  typing. The teacher's Clear clears it too.
- Pens down. A top-bar button stops all drawing and typing in the room at once
  and asks students to look up ("Eyes on your teacher"). Students can still
  read their answer, so they can explain it when called on. It applies to
  students who join later, survives teacher refreshes and server restarts, and
  "Pens up" lifts it.
- Optional countdown before Pens down: "Countdown before Pens down" in the
  More (⋯) menu (remembered in that browser). With it on, students see a
  10-second countdown and can finish their answer. The teacher can cancel it or
  choose "Pens down now". Students who join or refresh during it see the time
  left.
- Hub: `SetInputMode`, `SendText`, `SetFreeze(roomId, isFrozen,
  countdownSeconds)`; events `ReceiveText`, `StudentInputModeChanged` and
  `RoomFrozen` (with `countdownSeconds`). Join responses carry
  `freezeCountdownSeconds`.

### Changed
- While a student is typing, the lock note says "Typing is locked by your
  teacher". Locked answers stay readable, as before.

## [0.15.0] - 2026-12-13

### Added
- Sign-in for the iPad app (app 0.3.0), only when school sign-in is on
  (`Auth:Mode`). The app opens `/auth/app/start` in Apple's sign-in sheet,
  which goes through the usual sign-in and hands the app a one-time code;
  the app swaps it at `/auth/app/token` (with PKCE) for an app token and sends
  that as a bearer token to the hub. Signed-in pupils join under their account
  name. Tokens last `Auth:AppTokenDays` (30 days) and are encrypted with the
  same data-protection keys as the sign-in cookie. Nothing changes with
  sign-in off, and there is nothing new to register in Entra.

## [0.14.0] - 2026-12-13

### Added
- School sign-in with Microsoft (Entra ID), built in but **off** unless the
  server sets `Auth:Mode` to `Entra`. Without it nothing changes: staff code
  and typed names as before.
  - Teachers are signed in when they open WhitePad (silently if already
    signed in to Microsoft, otherwise with a "Sign in with school account"
    button). Only accounts with the Teacher app role (`Auth:TeacherRole`) can
    start rooms; the staff code isn't used. A room can only be reopened by the
    account that started it. Signed in as / Sign out on the start page and in
    the dashboard's More menu.
  - Students on the web are signed in silently when possible and join under
    their account name with nothing to type. Otherwise they type a name as
    before or tap "Sign in with school account". `Auth:AllowAnonymousStudents`
    (on by default) can require signing in; keep it on until the iPad app
    signs in.
  - `DataProtection:KeysPath` keeps sign-ins across restarts.
  - `Auth:Mode` `Dev`: a development stand-in for Microsoft sign-in (pick a
    name and whether you're a teacher), refused outside Development. The
    browser tests use it.
- IIS deployment kit for the school server: `tools/New-WhitePadSite.ps1` (app
  pool with no recycling, gMSA identity, WebSocket check, protected data
  folder, server settings), `tools/Publish-WhitePad.ps1` (build, backup,
  deploy, health check), `tools/New-EntraAppRegistration.ps1` (app with
  Teacher and Student roles) and the guide `docs/DEPLOY-IIS.md`.

### Changed
- The teacher dashboard shows the server's reason when it can't open a room
  (for example "Room not found") instead of a general message.
- `/api/room-settings` also says whether school sign-in is on (`auth`) and
  whether students may join without signing in (`anonymousStudents`); new
  `/api/me` says who is signed in (always nobody with sign-in off).

## [0.13.0] - 2026-12-13

### Changed
- New teacher dashboard. One screen with a slim top bar showing the room name,
  how many have joined (and how many are offline), a Boards / Join switch, the
  join code, Ask a question, Lock all / Unlock all and a More menu. Controls
  that were spread over the header, a panel at the bottom and right-click
  menus are now in one place.
- Boards fill the screen in small, medium or large tiles, and can be sorted by
  joining order, name or confidence. Each tile shows small labels: confidence,
  answered, locked or offline. Students who need help are outlined in red.
  Actions are in a ⋯ menu on each tile (right-click still works): Show large,
  Lock, Clear board, Download image, Remove from room.
- Confidence bar: counts for Need help, Unsure, Got it and Not set. Click one
  to show only those students.
- While a question is set, it shows in a banner with how many have answered,
  plus Edit and Remove.
- Large view: click a board to see it full screen. Arrow buttons or the ← →
  keys step through the class; Esc goes back.
- The join screen is laid out for the projector: a big QR code, the join code
  and who has joined. New join code is on this screen.
- Lines and the paper pattern on tiles are drawn in proportion to the board
  and sharp on high-resolution screens. Thin pen lines no longer look faint on
  small tiles.
- New start page: type the room name (and the staff code, if the server needs
  one) straight on the page; there's no pop-up any more.
- Icons are drawn in the page, so they no longer show as boxes on PCs without
  emoji fonts.

### Added
- Download image: saves one student's board as a full-size PNG, with the paper
  colour and pattern. The file is named after the student and the time, e.g.
  `Ada 2026-12-13 10-42.png`.
- Download all boards (More menu): saves a zip of every board, e.g.
  `10X Maths 2026-12-13 10-42.zip`. Names are cleaned up for file names, and
  repeated names get (2), (3)…. Everything is made in the browser; nothing is
  stored on the server.
- Hide names (More menu): tiles say "Student 1, 2…", for showing the boards on
  the projector. Downloads still use real names.
- Planned school features are shown greyed out, ready for when WhitePad runs
  on the school server:
  - on the start page: Your classes (start your current lesson, choose a class)
    and Sign in with school account;
  - on the dashboard: Pick a student, Who's missing, and Confidence summary.
- New server setting `SchoolData:Enabled` (off by default; in Docker
  `SchoolData__Enabled`). It is sent to the pages at `/api/room-settings` and
  will switch those features on once they are built.

## [0.12.1] - 2026-12-13

### Changed
- The server runs on .NET 10 (the current long-term support version; .NET 8
  support ended in November 2026), the same as the school's other apps. The
  Docker image is built on .NET 10. Nothing changes for teachers or students.

## [0.12.0] - 2026-12-13

### Changed
- New student drawing screen: the page fills the screen and the tools sit in
  a slim rail on the left (pen, eraser, shapes, colour and size, undo, redo,
  page). Confidence and a More menu (clear board, settings, version) are in
  the top-right corner. Each opens a small panel beside it.
- The tools fade while the pen is on the page and come back a moment after it
  lifts, so they don't distract or get tapped by accident. The rail can also be
  folded away to one small button.

### Added
- More paper colours: yellow, blue, green, pink, lilac and grey (the tints used
  as coloured overlays for visual stress) as well as white and buff. Teacher
  tiles show them too.
- Left-handed layout (tools on the right) and an option to stop the tools
  fading, both in the More menu and remembered in the browser.
- Screen-reader labels and selected states on every drawing control; follows
  the system's reduce motion, reduce transparency and increased contrast
  settings.

## [0.11.1] - 2026-12-13

### Changed
- The teacher's start page (before creating a room) links to the server
  status page and the connection check; both open in a new tab.

## [0.11.0] - 2026-12-12

### Added
- Optional staff code for creating rooms: set `Room:StaffCode` (in Docker,
  `-e Room__StaffCode=...`) and the Create Room form asks for it, so someone
  who finds the site can't create rooms. Case and surrounding spaces are
  ignored; the browser can remember it ("Remember on this computer"). Ten wrong
  codes from one address within 10 minutes blocks that address for the rest
  of the 10 minutes. Without the setting, anyone can create rooms, as before.
  (Idea from PR #5.)
- `CreateRoomWithCode` hub method and `/api/room-settings` (says whether a
  code is needed, never the code). `CreateRoom` still works on servers
  without a code.

### Fixed
- A backend test that checked a removed student's "left" message before it
  had been sent, so it occasionally failed.

## [0.10.0] - 2026-12-12

### Added
- A student's board is kept in their browser, so refreshing the page,
  closing and reopening the tab, or Safari reloading a page it put to sleep
  brings the drawing back (with undo/redo, paper, pen settings, confidence
  and "answered") instead of a blank board, and the teacher's tile keeps it
  too. It is saved shortly after each change and as the page closes, one board
  per room, and removed after a day, when the teacher removes the student, or
  to make room if the browser's storage is full. The server still stores no
  drawings. (Idea from PR #5.)
- After a refresh or rejoin, the student's confidence and "answered" are sent
  to the teacher again with the board.

## [0.9.0] - 2026-12-12

### Added
- "New join code" button on the teacher's join screen. The current QR code,
  link and code stop working (say a photo of the QR code was shared outside
  the lesson) and a new one is shown. Students already in the room stay
  connected and can still reconnect or refresh: their page picks up the new
  code. Someone using the old link is told to ask the teacher for the current
  one.

### Changed
- Resuming a student session needs only the student's private session token,
  not the join code, so a new join code doesn't lock out students already in
  the room. Join and resume responses now include the room's current join code.
- Clearer message for an old or wrong join code.

## [0.8.0] - 2026-12-12

### Added
- Connection check page at `/check`, for a student, teacher or IT technician
  to open on any device. It checks the server can be reached, that WebSockets
  get through (school web filters sometimes block them, which makes drawing
  lag), and times 10 round trips over the live connection. Each problem comes
  with advice, and "Copy results for IT" copies a plain-text report including
  the device details. Linked from the join screen, the "can't connect" screen
  and the status page.
- `Ping` hub method (used by the check page to time round trips).

## [0.7.1] - 2026-12-12

### Removed
- The old waiting-room hub methods (`UnlockWaitingRoom`, `SetWaitingRoomEnabled`,
  `JoinFromWaitingRoom`), the `waitingRoomStateChanged` event and the waiting-room
  fields in the join response. Nothing used them: students have gone straight
  to the canvas since Stage 4. Saved rooms from older versions still load.

## [0.7.0] - 2026-12-12

### Added
- Server status page at `/status` (also opened by clicking the version label
  on the teacher screens): server version, how long it has been running, rooms
  open, teachers and students connected, messages per second and memory.
  Totals only, no room or student names. Refreshes every 5 seconds.
- `/health` endpoint and a Docker health check, so Unraid shows the container
  as healthy or unhealthy.
- The server now knows its own version (from `VERSION`), shown by `/health`
  and `/api/status`.

### Changed
- CI builds the Docker image on pull requests and checks it starts healthy.

## [0.6.0] - 2026-12-12

### Added
- Rooms survive a server restart (e.g. updating the Docker container). The
  server saves its rooms to `data/rooms.json` and loads them on start; the
  teacher dashboard and students reconnect to the same room, students resume
  as themselves and replay their boards, and lock state and the question are
  kept. Students who don't come back within 5 minutes are removed. In Docker,
  mount a volume at `/app/data` to keep the file across container updates.
  Settings: `Room:StateFile` (empty turns it off), `Room:RestoreGraceSeconds`.

## [0.5.1] - 2026-12-12

### Added
- The student page shows the version too: at the bottom of the tools panel
  and on the join screen.
- The iPad app now has its own version number (separate from this one),
  shown in the app.

## [0.5.0] - 2026-12-12

### Added
- iPad app: Apple Pencil pressure changes line width (same scale as the web
  app), and the full-rate Pencil input (up to 240 points a second) is used, so
  fast handwriting stays smooth.
- iPad app: ink is drawn slightly ahead of the Pencil tip using predicted
  touches, so it keeps up with the Pencil (display only, never sent).
- iPad app: palm rejection. Only one touch draws; the Pencil always wins, and
  a mark started by a palm just before the Pencil is removed (also from the
  teacher view); once the Pencil has been used, fingers stop drawing.

### Fixed
- iPad app: being locked mid-stroke keeps the stroke drawn so far.

## [0.4.0] - 2026-12-12

First numbered version, covering the Stage 4 reliability work so far.

### Added
- Version number (and build commit) shown on the teacher screens.
- iPad app: reconnects automatically after Wi-Fi drops or being backgrounded,
  resuming the same student (or rejoining under the same name), with a
  "Reconnecting…" banner (#12).
- iPad app: redraws the student's board for the teacher after a teacher
  refresh or reconnect (#11).
- Web: smooth (curved) strokes, Apple Pencil pressure changes line width,
  taps leave a dot; the iPad app uses the same stroke geometry (#13).
- Web: browser reconnects resume the same student; teacher refresh keeps the
  room; boards are resynced after drops (#6).
- Tests: browser end-to-end suite, iPad unit tests on Linux, iPad simulator and
  real-server integration tests in CI (#6, #10, #12).

### Fixed
- Student canvas is sharp on Retina iPads (was drawn at half resolution) (#13).
- iPad app honours the room lock when a student joins (#11, #12).
- Lock state survives teacher refreshes and applies to late joiners (#7).
- Server room state is thread-safe; kicked students are really removed (#8).
- Teacher dashboard no longer polls every tile canvas every 50 ms (#9).
