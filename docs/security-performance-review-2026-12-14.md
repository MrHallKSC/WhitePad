# Security and Performance Review — 2026-12-14

Read-only audit of WhitePad server/web `0.22.0` and iPad `0.8.0` (following security hardening PRs #40–#42). Every item below preserves existing classroom behaviour and wire contracts.

**Status legend:** `Implemented` (completed in server/web `0.23.0` / iPad `0.8.1`) · `Backlog` (recorded for a follow-up pass)

---

## Security Improvements

| # | Area | Summary | Status |
|---|---|---|---|
| S1 | Web (`teacher/boardRender.ts`) | Replace quadratic `O(N²)` `cut--` scan in `wrapText()` and 17-step linear shrink in `drawTypedAnswer()` with binary search and `maxLines` early-exit to prevent main-thread freezes on 2,000-character non-whitespace answers. | Implemented |
| S2 | Server (`Auth/AppSignIn.cs`, `Auth/SignInSessions.cs`) | Rate-limit `/auth/app/start` and `/auth/app/token`, cap pending `AppSignInCodes` with periodic pruning, and cap active iPad sessions per account to prevent memory/CPU/disk exhaustion. | Implemented |
| S3 | Server (`Services/InMemoryRoomStateManager.cs`, `Hubs/WhiteboardHub.cs`) | Enforce one active student seat per SignalR `ConnectionId` (and one per `(roomId, accountId)` in Entra mode) so a single connection cannot exhaust `MaxStudents` or leave permanently online ghost tiles. | Implemented |
| S4 | Server (`Auth/AuthSetup.cs`) | Hook `CookieAuthenticationOptions.Events.OnSigningOut` so Entra front-channel logout (`/signout-oidc`) revokes `SignInSessions` and aborts live hub connections. | Implemented |
| S5 | Server (`Hubs/WhiteboardHub.cs`) | Guard `KickStudent` and `JoinRoomAsStudent` with `room.MembershipGate` to eliminate the race with `ResumeStudentSession` that could leave a kicked pupil in `StudentsGroup`. | Implemented |
| S6 | iPad (`Models/StudentRoomSession.swift`) | Validate `pictureId` as a strict single path segment (`[A-Za-z0-9_-]`, max 128 chars), append path segments individually, and check HTTP 200, image `Content-Type`, timeout, and a 5 MiB size cap in `loadPicture`. | Implemented |
| S7 | Web (`teacher/teacherBoardState.ts`, `student/hooks/useSpotlight.ts`) | Enforce a generous per-student board cap (e.g. 50,000 points / 2,000 strokes+shapes, reset on Clear) to prevent browser memory exhaustion from a spamming client. | Backlog |
| S8 | Server (`Services/BoardPictureStore.cs`) | Index existing on-disk picture files once at startup (updating on add/remove) so unauthenticated cache misses on `GET /api/pictures/{id}` return `null` in `O(1)` without synchronous directory scans. | Backlog |
| S9a | iPad (`Services/KeychainSchoolAccountStore.swift`) | Switch Keychain item accessibility from `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` to `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` (foreground-only app). | Backlog |
| S9b | iPad (`App/AppRouter.swift`) | Ignore malformed external `whitepad://` URLs when already joined (don't wipe the active board) and cleanly close `session` + `hubClient` before switching rooms on valid deep links. | Backlog |
| S9c | Web (`student/StudentApp.tsx`) | Add a `savedAt` timestamp and 12-hour TTL/pruning to `whitepad.studentSession.*` entries in `localStorage` (matching `boardStore.ts`). | Backlog |
| S9d | Server (`Auth/SignInSessions.cs`) | Move `try/catch` inside the hourly cleanup `foreach` loop so one transient error or corrupt file does not abort cleanup of remaining sessions, and write session files via `.tmp` + atomic `File.Move`. | Backlog |
| S9e | Web (`src/WhitePad.Web/package.json`) | Run `npm audit fix` for bundled `react-router` / `@remix-run/router` advisories and plan upgrades for EOL `vite` 5 / `vitest` 2 dev dependencies. | Backlog |
| S9f | Docker (`Dockerfile`) | Run the runtime container as non-root `USER $APP_UID` with `chmod 700 /app/data` (requires a one-time `chown -R 1654:1654` on host-mounted Unraid appdata). | Backlog |

---

## Performance Improvements

| # | Area | Summary | Status |
|---|---|---|---|
| P1 | Web (`BoardCanvas.tsx`, `boardRender.ts`, `strokeRenderer.ts`, `useTeacherRoomConnection.ts`, `teacherBoardState.ts`, `RoomDashboard.tsx`, `StudentTile.tsx`) | Coalesce teacher stroke updates per `requestAnimationFrame`, avoid `O(B²)` point-array copying, render append-only batches incrementally via `fromSegment`, inline `renderStroke` segment math, and hoist/memoize static dashboard props. | Implemented |
| P2 | Web (`teacher/boardRender.ts`) | Skip the offscreen `inkLayer` pass when a board has no eraser strokes, and use grow-only `inkLayer` sizing with 9-arg `drawImage` sub-rect copies to avoid GPU texture thrashing across mixed board sizes. | Implemented |
| P3 | iPad (`Services/KeychainSchoolAccountStore.swift`, `Features/Whiteboard/NativeWhiteboardView.swift`) | Cache school accounts in memory inside `KeychainSchoolAccountStore` so `NativeWhiteboardView` / `JoinLinkEntryView` never run synchronous Keychain XPC calls (`SecItemCopyMatching`) on `@MainActor` at up to 120Hz. | Implemented |
| P4 | iPad (`NativeWhiteboardView.swift`, `BoardDrawing.swift`, `StudentRoomSession.swift`, `SpotlightView.swift`) | Isolate live 120Hz drawing state from `NativeWhiteboardView.body`, cache committed ink in an offscreen Retina bitmap (`CGImage`), use `O(1)` stroke/shape maps, batch `.dotted` paper into a single `Path` without `Scanner`, merge equal-width stroke segments, isolate `SpotlightBoard` observable updates, and pre-decode/evict `BoardPictureImages`. | Implemented |
| P5 | iPad (`Services/WhiteboardHubClient.swift`) | Reuse a single `JSONEncoder` and encode/decode typed SignalR invocation/completion payloads directly in one pass instead of 3–4× round-trips through `JSONValue` on `@MainActor`. | Backlog |
| P6 | Server (`Services/InMemoryRoomStateManager.cs`) | Add a `ConcurrentDictionary<string, (Room, Student)>` secondary index keyed by `ConnectionId` so `FindStudentByConnectionIdAsync`, `GetStudentByConnectionIdAsync`, and `MarkStudentDisconnectedAsync` run in lock-free `O(1)` without snapshotting `_rooms.Values` or locking unrelated rooms. | Implemented |
| P7 | Server (`Hubs/WhiteboardHub.cs`, `Services/RoomPersistenceService.cs`) | Throttle `room.LastActivityAt` updates on high-frequency drawing/text messages to at most once per minute so `RoomPersistenceService` stops serializing all rooms and calling `fsync` every 2 seconds nonstop while pupils draw. | Implemented |
| P8 | Server (`Hubs/RateLimitingHubFilter.cs`, `Hubs/WhiteboardHub.cs`, `Monitoring/ServerStatus.cs`) | Use nested `ConcurrentDictionary<connectionId, ConcurrentDictionary<method, SlidingWindowCounter>>` for zero-allocation hot-path checks and `O(1)` disconnects; cache room group names on `Room`; use `Environment.WorkingSet` instead of an undisposed `Process.GetCurrentProcess()`. | Implemented |
| P9 | Web (`student/DrawingPage.tsx`) | Switch fire-and-forget `SendStrokeBatch` (and replay calls) from `conn.invoke` to `conn.send` to eliminate unnecessary server-to-student SignalR completion frames on every 50 ms batch. | Implemented |
| P10 | Web (`student/DrawingPage.tsx`, `teacher/boardRender.ts`, `teacher/boardDownloads.ts`, `shared/boardPicture.ts`) | Move eraser cursor and shape-drag preview out of React state into refs/overlay canvas (eliminating 60–120Hz re-renders, double `getBoundingClientRect()`, and full-history redraws), batch dotted/lined/squared paper paths, reuse a single `<canvas>` in `downloadAllBoards`, and cap `boardPicture.ts` image cache size. | Implemented |
