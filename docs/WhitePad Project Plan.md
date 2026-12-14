# WhitePad: Live Mini-Whiteboards Web App
Project Plan and Specification (Updated)

## 1. Purpose
Build a web-based system that replaces physical mini whiteboards with stylus input on iPads. Students join a teacher-led room via QR code. The teacher dashboard shows live thumbnails of each student's writing and provides moderation controls.

**Primary goal**: Deliver a working MVP you can test at home (server on one machine, iPads on home Wi-Fi), then deploy on-prem on a school IIS-hosted server for in-school use.

## 1.5 Current delivery snapshot (14 December 2026)

- **Repository & Unraid test site** — server and web **0.23.0** and native
  iPad **0.8.1** are in the repository (adding rendering, 120Hz iPad drawing,
  and server hardening/scaling improvements). Server and web 0.22.0 are live
  on Unraid through Cloudflare with HTTPS, staff code and SignalR WebSocket
  round trips verified.
- **Student clients** — Safari and native iPad app 0.8.1 support drawing,
  typing, board rotation and reconnects. Physical iPad testing is pending.
- **Classroom controls** — QR joins go straight to the board. Pens down,
  Show to class and questions with pictures have shipped. Tile renaming is pending.
- **Scale** — the [ten-class simulation](../tests/WhitePad.Load/README.md#expected-load-for-ten-full-classes)
  passed with 290 connections. The school network and full-lesson tests remain open.
- **School** — the IIS kit and Entra integration are built. IT still needs
  to register the app, deploy it and verify sign-in on managed devices.
  Class lists and timetable integration are planned for Stage 11.

The stage descriptions and feature specifications include original design
goals. Use this snapshot for
release status and the [deployment guide](DEPLOY-IIS.md) for installation.

---

## 2. Target Users and Devices

### Students
- **Device**: School iPad (Safari or native app)
- **Input**: Apple Pencil (stylus) + single-finger touch
- **Access**: Join via QR code and URL
- **OS**: iPadOS 18 (excellent Pointer Events support, pressure sensitivity)

### Teachers
- **Device**: Windows desktop/laptop (Chrome/Edge)
- **Optional**: iPad teacher use later (same web UI)
- **Use case**: Run "rooms" for classes, see live work, and control flow (lock/unlock, clear, kick, Show to class)

---

## 3. Constraints and Assumptions

- **Typical room size**: 28 students
- **Scale target**: 10 simultaneous rooms (not necessarily at full activity all the time)
- **Network**: School Wi-Fi likely has client isolation (students cannot directly access teacher devices or other student devices)
- **Data**: Keep on the school network for production
- **Authentication** — the Standalone test site uses staff codes and typed names.
  The School profile requires Microsoft Entra sign-in for teachers and pupils.
- **Hosting** — local Kestrel for development, Docker on Unraid for home
  testing and IIS in-process hosting for the school deployment.

- **Development approach**: Local-first, validate with home iPads, then deploy to school infrastructure

---

## 3.5. Development Environment Setup

### Required Software
- **Visual Studio 2022** (Community Edition) OR **Visual Studio Code**
- **.NET 10 SDK** (LTS version)
- **Node.js 20+** (for React frontend build tooling)
- **Git** (version control)

### Local HTTPS Setup
```bash
# Trust the .NET development certificate
dotnet dev-certs https --trust
```
Use the localhost certificate for development. For iPad testing, use the
trusted HTTPS test site or an approved school origin. The iPad app checks
both pasted links and app links against its configured server list.

---

## 4. High-Level Architecture

### Components
1. **Student Web App**
   - Canvas-based drawing surface OR text input area
   - Joins a room via QR code / link
   - Streams stroke events or text updates to the server
   - Receives room commands (lock, freeze, clear, kick)

2. **Teacher Web App**
   - Creates and manages rooms
   - Displays join QR code and join link
   - Shows a grid of live thumbnails (one per student)
   - Controls: lock/unlock, freeze/unfreeze, clear all, clear individual, kick, rotate join token, spotlight a student

3. **Realtime Server (on-prem / local)**
   - Manages rooms, presence, commands
   - Relays student stroke/text events to teacher dashboard
   - Keeps room metadata and uploaded pictures. Students retain and replay ink and text.
   - Provides basic APIs for room creation and session management

### Networking Implications (Client Isolation)
- Students never connect to teacher devices
- Both student iPads and teacher browsers connect only to a **central server**
- **Production requirement**: Student Wi-Fi must reach the server on **HTTPS (TCP 443)**
- If student Wi-Fi cannot reach internal servers, you will need an IT change: whitelist the server (hostname/IP + port)

---

## 4.5. Technology Stack

### Backend
- **ASP.NET Core 10** (LTS version, cross-platform)
- **SignalR** for WebSocket/long-polling realtime communication
  - Native IIS integration
  - Built-in reconnection handling
  - Automatic transport fallback (WebSocket → SSE → Long Polling)
  - Excellent for room/group management
- **Room state** in a concurrent dictionary with file-backed persistence across restarts

### Frontend
- **React 18** with **TypeScript** (type safety for complex state management)
- **Vite** for fast development and optimized production builds
- Matching pressure-sensitive stroke geometry in TypeScript and Swift
- **@microsoft/signalr** client library (official SignalR JavaScript client)
- **qrcode.react** for QR code generation

### Deployment
- Unraid runs the Standalone Docker image through Cloudflare Tunnel.
- The School profile uses a single IIS worker process. See [Deploying WhitePad on IIS](DEPLOY-IIS.md).

### Development Tools
- **Visual Studio 2022** or **VS Code** with C# extension
- **Node.js 20+** for frontend tooling (Vite, npm)
- **.NET 10 SDK**
- **Browser DevTools** (Chrome/Edge for debugging, Safari Web Inspector for iPad debugging)

---

## 5. Data Model Overview (Conceptual)

### Room
- `roomId` (unique identifier, GUID)
- `teacherSessionId` (server-side identity for the teacher connection)
- `joinToken` (short-lived token embedded in QR code, regeneratable)
- `createdAt`, `lastActivityAt` (default expiry after 12 hours of inactivity)
- `roomSettings`
  - `isLocked` (bool)
  - `isFrozen` (bool)
  - `maxStudents` (default 28, configurable)

### Student Participant
- `studentId` (server-generated GUID, stable for the session)
- `displayName` (account name when signed in, otherwise typed or generated)
- `connectedAt`, `lastSeenAt`
- `inputMode` ("draw" or "type")
- `boardAspect` (width divided by height). The device holds strokes and text.

### Stroke Event (Vector-Based)
- A stroke is a series of points between "pen down" and "pen up"
- Each point includes:
  - `x`, `y` coordinates (**normalized 0-1** for screen independence)
  - `pressure` (0-1, from Apple Pencil)
  - `timestamp` (optional, for interpolation)
- Clients send `SendStrokeBatch` about every 50 ms and mark the final batch complete.

### Text Event
- `SendText` carries the current answer after a 300 ms typing pause.
  The teacher receives `ReceiveText` with the student ID and text.

### Board Commands (Teacher → Students)
- `lock`/`unlock` writing (disables both drawing and typing)
- `freeze`/`unfreeze` streaming (stops updates, disables input)
- `clear` board (all students or specific student)
- `kick` student (disconnect and invalidate their session)
- `rotateJoinToken` (invalidate current QR, generate new one)

---

## 6. Non-Functional Requirements

### Performance
- Teacher sees updates within **~200 ms** on a normal LAN
- System remains responsive with:
  - 28 active students in one room
  - 10 rooms concurrently
- Stroke streaming uses **batching** (50ms windows) and **rate limiting** to avoid Wi-Fi spikes

### Reliability
- Students retry after a Wi-Fi drop and replay their work after reconnecting.
- Teachers receive a board replay on refresh. Opening a replacement dashboard ends the previous connection.

### Privacy and retention
- Saved rooms contain names, tokens, account IDs where applicable, questions
  and classroom settings. The server also stores board pictures and sign-in
  records. Restrict access to the data directory.
- Rooms expire after 12 hours of inactivity by default. Browser boards are
  scoped to the account and room and retained for up to a day.
- School IT still needs to agree retention and backup policy before the pilot.

### Security
- Teachers can rotate the join code. A signed-in pupil must match the saved
  account to resume with a session token.
- School dashboards require the teacher role, room ownership and the teacher
  token. Native app tokens grant pupil access only.
- Production requires HTTPS for application traffic. Limits apply per hub
  method and connection, including 2,400 stroke batches per minute.

### Accessibility and Usability
- Clear "you are connected" status on student and teacher views
- Teacher controls are obvious and fast to access
- **Text input alternative** for students who cannot use stylus (Stage 3)
- Keyboard shortcuts for teacher (lock, freeze, clear)

---

## 7. User Stories and Acceptance Criteria

### Teacher

1. **Create room**
   - Can start a new room from the teacher UI
   - Teacher UI shows a QR code and join link
   - **Acceptance**: Scanning the QR on iPad opens the join page and joins the correct room

2. **See student thumbnails live**
   - Teacher sees one tile per connected student
   - Tiles update while students write (draw or type)
   - **Acceptance**: Writing on an iPad updates the matching tile within ~200 ms on home Wi-Fi

3. **Spotlight a student**
   - Teacher clicks a tile to open a larger view
   - **Acceptance**: Spotlight view shows the full board and continues updating

4. **Lock/unlock**
   - Teacher can lock writing (disables both drawing and typing)
   - **Acceptance**: Student cannot draw or type while locked; unlock restores input

5. **Freeze/unfreeze**
   - Teacher can freeze room (stops streaming AND disables input)
   - **Acceptance**: Freeze stops live updates and disables student input; unfreeze resumes both

6. **Clear all / clear individual**
   - Teacher can clear the whole room or one student
   - **Acceptance**: Board clears immediately on student device and teacher view

7. **Kick + rotate join token**
   - Teacher can remove a participant and refresh the join QR/token
   - **Acceptance**: Kicked user is disconnected and cannot rejoin using the old QR

### Student

1. **Join room**
   - Student scans QR and joins without typing anything (MVP)
   - **Acceptance**: Student sees a drawing board or text input and "Connected" indicator

2. **Write with Apple Pencil**
   - Pen input draws smoothly with pressure sensitivity
   - **Acceptance**: Lines appear without lag; pressure affects thickness

3. **Type answer (alternative mode)**
   - Student can toggle to text input mode
   - **Acceptance**: Typed text appears in teacher's view of that student's tile

4. **Respond to teacher commands**
   - Lock/freeze/clear apply quickly
   - **Acceptance**: Commands take effect in under 1 second

---

## 8. Product Stages (Progress Plan)

Each stage includes: goals, deliverables, and "done" criteria.

### Stage 0 — Project Setup and Decisions (COMPLETE)
**Goals**
- Lock the MVP scope and architecture
- Decide the front-end and back-end approach
- Define message shapes for strokes and commands
- Set up project structure

**Deliverables**
- ✅ Updated project plan (this document)
- ✅ Repo structure created
- ✅ Architecture documentation (`docs/stage0-architecture.md`)
- ✅ Message/event spec (`docs/stage0-message-contracts.md`)
- ✅ UI wireframes (`docs/stage0-wireframes.md`)
- ✅ Repo structure plan (`docs/stage0-repo-structure.md`)

**Done criteria**
- You can explain the system in one diagram and list the events
- Project folders are ready for Stage 1 implementation

---

### Stage 1 — Local Windows Machine MVP (Browser-Only) ✅ COMPLETE
**Goals**
- Prove the realtime room concept on a single development machine
- Run ASP.NET Core standalone (Kestrel), no IIS required
- Teacher and simulated students all on localhost

**Scope**
- Self-contained .NET console app that hosts:
  - SignalR hub for realtime messaging
  - Static file serving for React frontend
  - HTTPS via dev certificate
- Teacher UI:
  - Create room button
  - Show join link (no QR yet)
  - Grid of connected student tiles
- Student UI:
  - Join via link (room ID in URL)
  - Draw on canvas with pointer events
- Basic presence:
  - Student connects/disconnects updates tile list
- Realtime:
  - Strokes stream from student tabs to teacher grid using SignalR

**Deliverables**
- ✅ Single Visual Studio solution:
  - `WhitePad.Server` (ASP.NET Core + SignalR)
  - `WhitePad.Web` (React frontend, built and served by Server)
- ✅ Run with `dotnet run` or F5 in Visual Studio
- ✅ Teacher opens `https://localhost:5001/teacher`
- ✅ Student tabs open `https://localhost:5001/join?room=xxx`

**Done criteria**
- ✅ You can run the app, open 1 teacher tab and 5-10 student tabs in Chrome
- ✅ Drawing in student tabs appears in teacher grid within 200ms
- ✅ All basic SignalR events working (join, disconnect, stroke streaming)

**Completion Notes**
- Successfully tested with multiple student tabs
- Fixed React double-render issues (removed StrictMode)
- Fixed stroke rendering bug (startIndex calculation and canvas path continuation)
- Real-time stroke streaming working reliably with <200ms latency
- Basic presence management working (connect/disconnect)

---

### Stage 2 — Drawing Tools and Enhancements (Local Demo Features) ✅ COMPLETE
**Goals**
- Add essential drawing tools for classroom use
- Create a feature-rich local prototype to demonstrate to school
- Improve student drawing experience with color and thickness options
- Add undo/redo functionality
- Provide eraser tool

**Scope Additions**
- **Student drawing tools**:
  - **Color picker**: Palette of 8-12 colors (black, red, blue, green, orange, purple, brown, yellow, etc.)
  - **Pen thickness selector**: 3-5 thickness options (thin, medium, thick, very thick, extra thick)
  - **Eraser tool**: Toggle between pen and eraser mode
  - **Undo/redo**: Undo last stroke, redo undone strokes (limited history, e.g., last 20 strokes)
  - **Clear button**: Student can clear their own board (with confirmation)
  - **Confidence traffic light**: Red/Amber/Green selector for student confidence level
- **UI improvements**:
  - Compact toolbar at top or side of canvas
  - Visual feedback for selected tool/color/thickness
  - Keyboard shortcuts for quick tool switching
  - Confidence indicator (colored circle) visible to student
- **Teacher dashboard updates**:
  - Show current tool/color in student tiles (optional indicator)
  - Undo/redo actions sync to teacher view
  - Erased content removed from teacher view
  - **Confidence indicator**: Small colored circle (red/amber/green) in bottom-right corner of each student tile
  - **Confidence summary bar**: Top of teacher dashboard shows proportion of students at each confidence level (e.g., "🔴 3  🟡 8  🟢 12")

**Deliverables**
- Color picker component with preset palette
- Thickness selector UI (buttons or slider)
- Eraser mode toggle
- Undo/redo stack implementation (client-side)
- Updated stroke messages to include color and thickness
- Clear button with confirmation dialog
- Toolbar UI component for student app
- Confidence traffic light selector (3 buttons: red/amber/green)
- Confidence indicator on student tiles (bottom-right corner)
- Confidence summary component for teacher dashboard header
- Backend model for student confidence state
- SignalR messages for confidence changes

**Done Criteria**
- Students can select from multiple colors and see color change immediately
- Pen thickness changes are visible in drawn strokes
- Eraser removes strokes (or draws in background color)
- Undo removes last stroke, redo restores it
- All drawing tool changes sync correctly to teacher dashboard
- Toolbar is intuitive and doesn't obstruct drawing area
- Students can select confidence level (red/amber/green)
- Teacher sees confidence indicator on each student tile
- Teacher dashboard shows overall confidence summary (count per level)
- Confidence changes update in real-time (<200ms)
- **Demo-ready**: Can show school a feature-rich whiteboard on localhost with formative assessment tools

---

### Stage 3 — Shape Tools and Graph Aids (Local Demo Features) ✅ COMPLETE
**Goals**
- Add geometric shape tools for classroom use (math, science, diagrams)
- Provide graph axes and grid backgrounds for quantitative work
- Enable structured drawing for geometry and data visualization
- Complete the feature-rich local demo prototype

**Scope Additions**
- **Shape drawing tools**:
  - **Line tool**: Click two points to draw straight line
  - **Rectangle tool**: Click and drag to draw rectangle
  - **Square tool**: Click and drag to draw square (locked aspect ratio)
  - **Triangle tool**: Click three points to draw triangle
  - **Circle/Ellipse tool**: Click center and drag to set radius
  - **Arrow tool**: Line with arrowhead (useful for annotations)
- **Graph and grid aids**:
  - **Grid toggle**: Show/hide background grid (square or dot grid)
  - **Axes tool**: Draw x/y axes with origin at center OR bottom-left
    - Configurable scale and labels
    - Snap-to-grid option
  - **Ruler overlay** (optional): Temporary measurement guide
- **Shape properties**:
  - Filled vs outline shapes (toggle)
  - Dashed/dotted line styles
  - Use current color and thickness settings
- **UI additions**:
  - Shape palette in toolbar
  - Mode indicator (freehand / line / rectangle / etc.)
  - Grid settings panel

**Deliverables**
- Shape tool implementations for each geometric shape
- Axes drawing tool with configurable origin
- Grid background toggle with settings
- Shape drawing UI (tool palette)
- Line style options (solid, dashed, dotted)
- Fill/outline toggle for shapes
- Updated message contracts for shape data

**Done Criteria**
- Students can draw basic geometric shapes accurately
- Axes tool creates proper coordinate systems
- Grid background aids drawing without cluttering view
- Shapes render correctly on teacher dashboard
- All tools work smoothly with mouse/trackpad (iPad testing comes later)
- **School demo ready**: Feature-complete local prototype demonstrates viability

**Suggested Future Additions** (for later stages):
- **Highlighter tool**: Semi-transparent pen for emphasis
- **Text tool**: Add text labels to drawings
- **Select/move tool**: Select and reposition drawn elements
- **Snap-to-grid**: Shapes align to grid lines automatically
- **Angle measurement**: Show angle between lines
- **Protractor overlay**: Temporary angle guide
- **Color fill**: Fill closed shapes with color

---

### Stage 4 — iPad testing (code complete, physical devices pending)

Use the [regression matrix](stage4-regression-test-matrix.md) on the test
site in both Safari and the native app. Test multiple iPad generations,
primarily landscape with keyboard stands. Check Pencil pressure, palm
rejection, tool selection and rotation with ink on the board. Verify
that QR joins, locks, teacher refreshes and Wi-Fi recovery work across
devices. Measure perceived delay separately from server delivery time.

---

### Stage 5 — Classroom Controls + Text Input (Mostly done: typed answers and Pens down in server 0.16.0 / iPad app 0.4.0; spotlight in 0.17.0 / 0.5.0; rename to do)

**Shipped (0.16.0)**: draw/type toggle on the tool rail (web and iPad app), typed
answers on teacher tiles (fitted to the tile), "Pens down" for the whole room
(answers stay readable, so the teacher can cold-call students to explain them),
optional 10-second to five-minute countdown before Pens down. Lock, clear, kick and new join
code shipped in Stage 4. The large view (Stage 4 dashboard redesign) is the
teacher's spotlight; **Show to class (0.17.0)** puts one student's board, live,
on every student's screen (name hidden unless the teacher shows it). Renaming
tiles is still to do.

**Goals**
- Add controls that make it classroom-ready
- Make it safe and manageable (kick, rotate QR)
- Add accessibility: text input as alternative to drawing

**Scope Additions**
- **Teacher controls**:
  - Lock/unlock room (disables student input)
  - Freeze/unfreeze room (stops streaming and input)
  - Clear all boards
  - Clear individual student board
  - Kick student (disconnect + invalidate session)
  - Rotate join token (invalidate old QR, generate new one)
  - Spotlight view (enlarge a student's board)
  - Rename student tiles (local to teacher only)
- **Student UI changes**:
  - **Input mode toggle**: "✏️ Draw" or "⌨️ Type" button
  - **Draw mode**: Canvas with Apple Pencil support (existing)
  - **Type mode**: Large text area, auto-resize, streams text to teacher
  - Clear/locked/frozen overlays and status banners
  - "Connected / Reconnecting / Disconnected" status indicator
- **Command acknowledgements**: Optional server → client confirmations for debugging

**Deliverables**
- Teacher control bar (lock, freeze, clear all buttons)
- Per-tile actions (spotlight, clear, kick, rename)
- Student input mode toggle (draw vs type)
- Text streaming events (`SendText` and `ReceiveText`)
- Teacher dashboard renders typed text in student tiles
- Visual indicators for locked/frozen states

**Done Criteria**
- You can run a full Q&A cycle:
  - Teacher asks question
  - Students respond (some draw, some type)
  - Teacher freezes room
  - Teacher spotlights a student
  - Teacher clears all
  - Teacher unlocks for next question
- Text input feels as responsive as drawing
- All controls work reliably

---

### Stage 6 — Robustness and scale testing

**Server simulation passed.** The SignalR load test runs nightly and on
demand. The [0.22.0 benchmark](../tests/WhitePad.Load/README.md#expected-load-for-ten-full-classes)
records the server load and how to repeat the test. The runner checks for
zero send errors, matching batch counts and a 95th percentile below 200 ms.
The original bandwidth target of under 1 Mbit/s per room remains unverified
on the school network. The full-activity simulation averaged about 5.9 Mbit/s
per room across both directions on the host.

**Existing safeguards and monitoring**

- Clients batch pen points every 50 ms. The server validates up to 256
  points per batch and limits each connection to 2,400 stroke batches per
  minute. The simulated workload averages about 900 per minute per pupil.
- `/status` reports connections, rooms, message rates and memory. Use
  `/check` at a pupil's desk for WebSocket availability and round-trip time.
- Browser tests cover board replay after a dropped connection, a refresh
  or a server restart. The ten-class test measures steady drawing separately.

**Validation still needed**

- Check teacher grid responsiveness and the 30 fps target on real hardware.
- Measure both directions of LAN traffic and pupil-to-screen latency on school Wi-Fi.
- Track memory and delivery over a full lesson, including reconnection and replay.
- Evaluate 20 and 30 rooms separately before increasing the capacity estimate.

---

### Stage 7 — IIS deployment preparation

The [deployment kit](DEPLOY-IIS.md) includes site setup, publishing,
Entra registration and session revocation scripts. Test the published
build with the ASP.NET Core 10 Hosting Bundle and WebSocket Protocol
enabled on the school server.

---

### Stage 8 — School deployment

IT approval and deployment are pending. Use the
[pilot sizing estimate](DEPLOY-IIS.md#capacity-planning-for-the-pilot) and
the measured load in section 11 for the IT request.

- Agree the server placement, hostname, trusted certificate and logging policy.
- Allow staff and student networks to reach the server over HTTPS on TCP 443
  and verify access to Microsoft sign-in. Devices need no direct peer access.
- Register Entra, configure roles and set the managed iPad server list.
- Publish and verify health, WebSockets, sign-in, board recovery and revocation
  before the classroom pilot.

---

### Stage 9 — School Network Pilot (Real Classroom)
**Goals**
- Confirm student Wi-Fi can reach the server
- Confirm client isolation does not matter (it should not)
- Validate teacher workflow in a real lesson
- Gather feedback for improvements

**Scope**
- Exercise classroom controls with physical devices
- Run the existing `/check` page for each test network
  - Connection test (can reach server?)
  - Latency estimate (ping/round-trip time)
  - WebSocket availability check
- Teacher training / quick start guide
- Student quick reference (how to join, what to do if disconnected)

**Done Criteria**
- A full class (28 students) can join within 2 minutes
- Teacher grid updates reliably during active use
- No major network issues (if there are, work with IT to resolve)
- Teacher feedback is positive or constructive

---

### Stage 10 — Microsoft authentication (implemented, school verification pending)

The School profile requires Entra sign-in. The teacher role controls room
creation. The room owner must still have the role to reopen the dashboard.
Pupils join with their school names. Anonymous joins remain available for
Standalone testing. Development sign-in is restricted to Development.

Verify the following with school IT before rollout.

- Assign the Teacher role and check that pupils cannot start rooms.
- Confirm that changing accounts prevents a pupil from resuming someone else's work.
- Check that browser sign-out closes live dashboards and clears local work.
- Verify that revoking one iPad sign-in disconnects that session while another
  device stays signed in. See the [IT procedure](DEPLOY-IIS.md#managed-ipads-and-revocation).

---

### Stage 11 — School Data: Classes, Timetable and Rosters (After Stage 10)
**Goals**
- Use the school's iSAMS data (the hourly copy KSC Insights already reads in
  `kscdata` on ksc-db) so teachers pick a class instead of typing, and the
  dashboard knows who should be there
- Read only; WhitePad copies nothing to disk beyond what a live room needs

**Depends on**
- Stage 10 (Entra account IDs identify signed-in users. Email can link them to school records.)
- Hosting on the school server (ksc-apps), which can reach ksc-db
- Read-only access for WhitePad (preferably its app pool gMSA, else a SQL login), granted by
  whoever owns `kscdata`. IT checklist: `docs/DEPLOY-IIS.md`, section 8

**Data used** (Insights' tables; SELECT only, fewest columns)
- `isams.Staff`: staff codes and email (signed-in email → teacher codes; teaching staff)
- `isq.TeachingSet`, `isq.Subject`: the teacher's classes (set code, subject, year)
- `isq.SetPupil`, `isq.Pupil`: class lists (SchoolId, preferred name, surname, email,
  year, form, tutor code)
- `isams.PupilPeriod` + `isams.TimetableTeacher`: co-taught classes
- `dbo.vw_PersonTimetable`, `dbo.vw_TimetableWeeks`: the current lesson (period, times, room, Week A/B)

**Features**
1. **Class list on the dashboard**: a tile for every pupil in the class, sorted by
   surname; pupils who haven't joined are shown greyed out (who is missing, who
   joined the wrong room)
2. **Start the current lesson in one tap**: Create Room suggests the class
   being taught now ("Start 10X/Ma1 · Period 3 · M12"); other classes and tutor
   group listed below; the room tidies itself up after the lesson
3. **Proper names everywhere**: preferred name + surname from the school data,
   no typing; downloads named from them (zip `10X-Ma1 2026-12-13 P3`, files
   `Surname Forename.png`)
4. **Only staff create rooms**: teaching staff in `isams.Staff`, replacing the staff code
5. **Only the class can join**: pupils in the class go straight in; anyone else
   waits for the teacher to let them in, or is refused (works with the lock)
6. **Paper colour remembered per pupil**: a pupil's paper tint (visual stress)
   follows them to every lesson. First on the device; taking it from
   learning-support records needs IT and the learning-support lead to agree
7. **Co-teachers and cover**: both teachers of a shared class see it; cover
   teachers too if the iSAMS extract includes cover (to check)
8. **Random pupil picker**: from the class list, for cold-calling (skips absent pupils)
9. **Confidence summary export**: at the end of a lesson, download who marked
   Unsure / Need help (CSV), made in the browser, nothing kept on the server

**Not doing**
- Copying learning-support data into WhitePad (link to Insights instead, if wanted)
- Taking registers (iSAMS stays the register)
- Keeping pupils' work or confidence history on the server (see Stage 12)

**Privacy and fallback**
- No pupil data in the repo; made-up data for development (like Insights' `sql/dev`)
- Pupil names in the saved rooms file are protected like the tokens already in it
- Off by default; if the data can't be reached, typed room names and joining by
  link still work

**Done Criteria**
- A teacher signs in and starts the current lesson's class in one tap
- The dashboard shows the whole class, joined or not, with correct names
- Downloads and the confidence export carry the class and pupil names
- IT and the data owner have approved the database access

---

### Stage 12 — Exports and Retention (Future)
**Goals**
- Save session snapshots and export boards (PNG/PDF)
- Define retention controls and safeguarding posture
- Allow teachers to keep records of student work

**Features**
- **Export**:
  - Per-student image (PNG/SVG)
  - Full-class grid PDF
  - Text responses as CSV or PDF
- **Storage**:
  - Store stroke JSON and/or rendered images on server or SharePoint
  - Configure retention windows (e.g., 30 days, then auto-delete)
- **Safeguarding**:
  - Document data handling policy
  - GDPR/privacy compliance (school data protection officer approval)

**Done Criteria**
- Teacher can export a session safely and predictably
- Data retention is documented and configurable
- School DPO has approved the data handling approach

---

## 9. Detailed Functional Specification (MVP + Controls)

### Student App

#### Join Room
- Scan QR code or open join link
- Joins directly after entering a name on the test site or signing in at school
- Shows "Connected" status indicator

#### Input Mode Toggle
Student can choose between two modes:

**Draw Mode** (default):
- Canvas drawing surface (full screen, landscape orientation)
- Apple Pencil and finger input (configurable; recommend Pencil-only)
- Pen color/width (can start with fixed black pen for MVP)
- Pressure-sensitive strokes on both Safari and the iPad app
- Clear local board when commanded by teacher

**Type Mode** (accessibility alternative):
- Large text area for typed answers
- Auto-resize to fit content
- Optional: character count indicator
- Streams text updates to teacher (after a 300 ms typing pause)

#### Status Banner
- **Connected**: Green indicator, normal operation
- **Reconnecting**: Yellow indicator, attempting to reconnect
- **Disconnected**: Red indicator, show "Lost connection" message
- **Locked**: Overlay message "Drawing locked by teacher", input disabled
- **Frozen**: Overlay message "Frozen - stop writing", input disabled

#### Behavior Under Commands
- **Lock**: Disable both drawing and typing, show overlay
- **Freeze**: Stop streaming and disable input, show overlay
- **Clear**: Clear canvas AND text area immediately
- **Kick** invalidates the pupil’s session. Rotate the join code to prevent fresh joins with the old link.

---

### Teacher App

#### Room Creation Page
- **Create Room** button
- On creation:
  - Generate unique room ID (GUID)
  - Generate join token (short random string)
  - Show QR code (encodes join URL with room ID and token)
  - Show join link (text, for manual entry)
- **Rotate Token** button (invalidates old QR, generates new one)

#### Room Dashboard (Grid View)
- **Tile grid**:
  - One tile per connected student
  - 4-7 columns (responsive, based on screen width)
  - Tile shows:
    - Student display name (teacher renaming is planned)
    - Live preview of their board (canvas or text)
    - Status indicators: actively drawing (green border), disconnected (greyed out), input mode icon (✏️ or ⌨️)
- **Student count**: "Connected: 24/28"
- **Active indicator**: "Active (drawing/typing in last 10s): 12"

#### Control Bar (Room-Level Actions)
- **Lock / Unlock** button (toggle): Disables all student input
- **Freeze / Unfreeze** button (toggle): Stops streaming and input
- **Clear All** button: Clears all student boards (with confirmation dialog)
- **End Room** (proposed). Leaving the dashboard currently leaves the room open.

#### Per-Tile Actions (Right-click or Tile Menu)
- **Spotlight**: Open enlarged view of this student's board
- **Clear**: Clear only this student's board
- **Kick**: Disconnect this student
- **Rename** (planned). Allow a local display name on the teacher dashboard.
- **Hide** (optional): Hide this tile from grid (local UI only, doesn't disconnect student)

#### Spotlight View
- Large canvas rendering of selected student's board
- Continues updating in real-time
- "Back to Grid" button
- Optional: navigation arrows to next/previous student

#### Keyboard Shortcuts
- **Spacebar**: Toggle freeze (quick!)
- **L**: Toggle lock
- **C**: Clear all (with confirmation)
- **Escape**: Close spotlight view

---

### Server

Students keep their seats for 60 seconds after disconnection by default.
A restart restores rooms, and returning pupils have a five-minute grace
period by default. The teacher can rotate the join code without interrupting
existing sessions. See the [architecture summary](../AGENTS.md#architecture-summary).

---

## 10. Realtime event specification

The [hub contract](../src/WhitePad.Web/src/shared/constants/hubContract.ts)
lists current method and event names. Students send `SendStrokeBatch`,
`SendShape` and `SendText` to the server. The teacher receives their work,
and Show to class shares only the selected board with other pupils.
After a teacher reconnects, `ResyncRequested` prompts each client to replay
its own board. See the [message reference](stage0-message-contracts.md).

---

## 11. Performance and Bandwidth Targets

### Measured load for ten full classes

On 13 December 2026, server 0.22.0 handled 280 simulated pupils and ten
teacher connections on one four-core host. It delivered all 124,981 batches
over 30 seconds at 4,166 batches/s. Average CPU was 0.90 cores (22.5% of the
host), peak CPU was 1.83 cores (45.8%) and peak resident memory was 174 MiB.

Local loopback traffic averaged approximately **58.9 Mbit/s across both
directions**. This includes pupils sending ink to WhitePad and WhitePad
relaying it to teachers. The previous rough bandwidth estimates assumed
lighter activity. Use the [measurement details](../tests/WhitePad.Load/README.md#expected-load-for-ten-full-classes)
when planning the school pilot. Actual Wi-Fi usage is still unknown.

The 95th percentile of 2 ms covers batch send to teacher receipt on the
same host. The following end-to-end targets still require real devices.

### Performance Targets
- **Latency**: Student writes → teacher sees update in <200 ms (LAN), <500 ms (Wi-Fi)
- **Frame rate**: Teacher dashboard updates at 30 fps minimum per tile
- **Reconnection**: Auto-reconnect within 5 seconds on brief disconnect
- **Room capacity**: 28 students per room, 10 rooms concurrently, no lag

---

## 12. Production on IIS (What IT Needs to Know)

Use the [IIS deployment guide](DEPLOY-IIS.md) for the current prerequisites,
permissions, school sign-in settings, deployment and rollback procedure.
Schedule updates between lessons. Room metadata survives a restart, while
students reconnect and replay their own answers.

---

## 13. Risks and Mitigations

### Risk: Student Wi-Fi Cannot Reach Internal Server
**Mitigation**:
- Host in a whitelisted zone (DMZ or accessible from student VLAN)
- Allow TCP 443 from student VLAN to server hostname
- Use the existing `/check` connectivity page
- Work with IT during pilot (Stage 9) to resolve any firewall issues

### Risk: iPad Safari Pencil Issues
**Mitigation**:
- Validate early in Stage 4 (home testing with real iPads)
- Use Pointer Events API (excellent support in iPadOS 18)
- Handle palm rejection sensibly (ignore touch when pen is active)
- Test on multiple iPad models if possible (9.7", 11", 12.9")
- Benefit: Stages 2-3 will have all drawing tools ready for comprehensive iPad testing

### Risk: Wi-Fi Contention in Busy Lessons
**Mitigation**:
- Batching + rate limiting (Stage 4)
- Point decimation (drop redundant points in fast strokes)
- Avoid image streaming (use vector strokes only)
- Monitor bandwidth during the classroom pilot (Stage 9)

### Risk: Misuse (Draw Inappropriate Content)
**Mitigation**:
- Quick **kick** button (immediate disconnect)
- **Rotate join token** (prevent kicked student from rejoining)
- A teacher action to end a lesson and disconnect everyone remains a proposal.
- Teacher can monitor all boards in real-time (deterrent)

### Risk: iPad connectivity
Use a trusted HTTPS hostname, check the managed app server list and run
`/check` from the student network before the lesson.

### Risk: Concurrent Teacher Sessions (Teacher Refreshes Browser)
**Mitigation**:
- One active teacher session per room (last connection wins)
- On teacher reconnect: invalidate old session, request state sync from all students
- Store `teacherSessionId` server-side, update on new connection

### Risk: Server restart during a lesson

Persist the room data directory and protect the sign-in keys. Verify that
clients reconnect and replay their boards. Work held only on an unavailable
student device cannot be reconstructed by the server.

---

## 14. Definition of MVP

**Core MVP is complete when**:
- A teacher can create a room and show a QR code
- Students can join on iPads and draw with Apple Pencil OR type text
- Teacher sees live thumbnails for all students (draw or type mode)
- Teacher controls work: lock, freeze, clear all, clear one, kick, rotate QR token, spotlight
- The system runs on a single server process at home (Stages 1-5)
- The system can be deployed to IIS for school pilot (Stages 7-8)
- Basic error handling and reconnection work reliably

**Feature-Rich Demo Prototype (Stages 1-3)** includes:
- All drawing tools: colors, thickness, eraser, undo/redo
- Shape tools: line, rectangle, square, triangle, circle, arrow
- Graph aids: grid background, axes (center or bottom-left origin)
- Runs on localhost for school demonstration

Beyond the original MVP, the app now supports Entra sign-in, saved rooms
and teacher downloads of individual PNGs or a class ZIP.

---

## 15. Stage 0 Outputs (Reference)

The following documents have been created in the `docs/` folder to guide implementation:

1. **`stage0-architecture.md`**: System architecture diagram, component descriptions, network flow
2. **`stage0-message-contracts.md`**: TypeScript interface definitions for all SignalR messages
3. **`stage0-wireframes.md`**: UI wireframes and screen descriptions for teacher and student apps
4. **`stage0-repo-structure.md`**: Full repository folder structure and file organization plan

**These documents serve as the blueprint for Stage 1 implementation.**

---

## 16. Next steps

1. Complete hands-on iPad testing in Safari and the native app.
2. Prepare the school IIS deployment with IT and validate Entra and managed devices.
3. Measure a full lesson and run a school Wi-Fi pilot before wider rollout.
4. Finish tile renaming and plan school data integration with IT (Stage 11).
