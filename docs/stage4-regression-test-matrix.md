# Stage 4 Regression Test Matrix

## Purpose
Lock down join, lock-state, viewer-sync, iPad input, and iOS overlay regressions.

Last updated: December 13, 2026 (teacher dashboard redesign in 0.13.0)

## Automated Coverage
- Backend (`dotnet test`), frontend unit (`npm test` in `src/WhitePad.Web`), browser
  end-to-end (`tests/WhitePad.E2E`, reconnects/refresh/restart) and iPad unit tests.
  See `TESTING-README.md` and the README test table.
- Keep this matrix as manual cross-device coverage; automated tests do not replace iPad validation.

## Environment Matrix
- Desktop teacher: Windows + Chrome (latest)
- Student tablet: iPadOS + Safari (latest)
- Optional second student: desktop/mobile browser
- Network: same LAN, production-like run (`npm run build` + `dotnet run`)

## Priority 0 (Must Pass Every Build)

### R0-1 Join Goes Straight To The Canvas
- Steps:
1. Student joins via URL/QR.
- Expected:
1. Student lands on the drawing page and can draw immediately.
2. Their tile appears on the teacher dashboard.

### R0-2 Late Joiner During Lock All
- Preconditions: teacher has clicked Lock all.
- Steps:
1. A new student joins.
2. Teacher clicks Unlock all.
- Expected:
1. The new student starts locked (overlay shown, no drawing).
2. They can draw after unlock.

### R0-3 Lock All Is Classroom Freeze (Not Waiting Room)
- Preconditions: student already in drawing mode.
- Steps:
1. Teacher clicks Lock all.
2. Teacher clicks Unlock all.
- Expected:
1. Student remains on drawing page with work visible.
2. Overlay/lock warning shown.
3. Drawing edits, toolbar actions, undo/redo/clear/confidence are blocked while locked.
4. Interaction resumes after unlock.

### R0-4 Boards Sync When Teacher Starts on the Join Screen
- Preconditions: teacher stays on the Join screen.
- Steps:
1. Student draws several strokes/shapes.
2. Teacher switches to Boards.
- Expected:
1. Existing drawings are visible immediately.
2. New drawings continue to appear in real-time.

### R0-5 iOS Picker Overlay Visibility
- Preconditions: student on iPad Safari drawing page.
- Steps:
1. Open Color picker.
2. Open Background picker.
- Expected:
1. Popups render above canvas and are fully visible.
2. Popups are interactive.
3. Tapping outside closes popup.

### R0-6 iPad Palm/Multi-Touch Rejection
- Preconditions: student on iPad Safari with finger and/or pencil.
- Steps:
1. Start drawing with one finger.
2. Touch with second finger while drawing.
3. Repeat with Apple Pencil + resting hand.
- Expected:
1. No zoom/pan behavior.
2. Only active pointer path is processed.
3. No stuck drawing state after extra touches.

## Priority 1 (Daily)

### R1-2 Kick/Rejoin State Reset
- Steps:
1. Teacher kicks student.
2. Student rejoins with same link.
- Expected:
1. Student lock state initializes correctly for the new session (locked only if Lock All is on).

### R1-4 New Join Code
- Steps:
1. With students in the room, teacher clicks New join code (Join screen).
2. A new device tries the old QR code; another scans the new one.
3. A student already in the room refreshes, and separately turns Wi-Fi off for over a minute and back on.
- Expected:
1. Old QR code: "This join code no longer works…"; new QR code joins.
2. Students already in the room stay on their boards through the refresh and the long drop.

### R1-5 Connection Check Page
- Steps:
1. On a school iPad on the school Wi-Fi, open `/check` (also linked from the join screen).
- Expected:
1. All three checks pass; if WebSockets are blocked, "Copy results for IT" gives a report to send.

### R1-6 Drawing Screen (tool rail, paper colours)
- Steps (Safari and the iPad app, landscape and portrait):
1. Draw a long stroke that passes under the tool rail and the top-right buttons.
2. Open each panel (pen size and eraser by tapping the tool in use, shapes, colour, page) and the More menu; pick options.
3. Choose each paper colour with Dots, Lines and Squares.
4. Turn on Left-handed layout; fold the rail away and back.
5. iPad app: double-tap the Pencil (with Settings > Apple Pencil on "Switch between current tool and eraser"); squeeze on a Pencil Pro.
6. VoiceOver on: move through the rail and panels.
- Expected:
1. Controls stay on screen at full strength while the Pencil is down, and the stroke isn't interrupted.
2. Panels open beside their button, stay on screen and close when drawing starts.
3. The teacher tile shows the same paper colour and pattern.
4. Rail moves to the right; folding it leaves one small button; choices are kept after a refresh / relaunch.
5. Double-tap swaps pen and eraser; squeeze shows or hides the tools.
6. Every control is read out with its name and whether it is selected.

### R1-7 Teacher Dashboard (projector and laptop)
- Steps (Windows + Chrome and Edge, laptop screen and the classroom projector, 1024×768 too):
1. Create a room; show the Join screen on the projector; students join.
2. Switch to Boards; try Small, Medium and Large and each Sort; click a confidence count, then click it again.
3. Ask a question; students tap Answer; Edit it, then Remove it.
4. Open a tile's ⋯ menu and right-click a tile: Lock, Clear board, Download image, Remove from room.
5. Click a board: step with ← → and the arrow buttons; Esc.
6. More → Hide names, then Download all boards; open the zip.
7. Lock all, then Unlock all; More → Clear all boards.
- Expected:
1. QR code and join code readable from the back of the room; joined names appear as students arrive.
2. Tiles fill the width with no gaps; students marked Need help are outlined red; the filter shows only that level.
3. Banner shows the question and "n of N answered".
4. Each action works on that student only; the PNG is named `Name yyyy-mm-dd hh-mm.png` and shows the paper colour and pattern.
5. Large view fills the screen and keeps up with live drawing.
6. Tiles say Student 1, 2…; the zip has one image per student, named after them.
7. Every student's board is locked/unlocked/cleared; all icons draw properly (no boxes).

### R1-8 Typed Answers and Pens Down (web and iPad app)
- Steps (iPads in Safari and the app, plus a laptop):
1. Students tap "Type your answer" and type (iPad keyboard, and Scribble with the Pencil); one switches back to drawing and then to typing again.
2. A student clears while typing; another clears while drawing.
3. Teacher refreshes the dashboard; a student refreshes (Safari) or loses Wi-Fi briefly (app).
4. Teacher presses Pens down; asks a student to read their answer out.
5. Pens up; the arrow beside Pens down → "10 seconds"; then Cancel; then Pens down and Pens down now.
6. Lock all while students are typing.
- Expected:
1. Tiles show the typed answers large and readable, within a second of typing; switching back shows the drawing, and the typed answer is still there.
2. Clear while typing empties only the typed answer; clear while drawing leaves the typed answer.
3. Typed answers come back on the tiles.
4. Nobody can draw, type or tap the tools; every answer stays clear to read with "Pens down · Eyes on your teacher" at the bottom; the iPad keyboard goes away.
5. Students see a 10-second countdown and can keep writing; Cancel removes it; Pens down now puts pens down straight away.
6. Typing stops ("Typing is locked by your teacher"); answers stay readable.

### R1-9 Show to Class (spotlight) and the iPad Join Screens
- Steps (iPads in Safari and the app, plus a laptop):
1. Teacher picks "Show to class" on a tile (or in the large view); the student keeps drawing, undoes, switches to typing, clears.
2. Teacher presses "Show name", then "Hide name".
3. A watching student refreshes (Safari) or loses Wi-Fi briefly (app); a new student joins.
4. Teacher refreshes the dashboard; then "Stop showing".
5. Show a student, then kick them.
6. In the iPad app: paste a join link (Paste button), Continue, type a name, Join; then a bad link; then "Use a different link".
- Expected:
1. Every other student sees that board full screen, live, and can't draw or type; the student shown sees "Your board is on everyone's screen" and carries on working.
2. Students' title changes from "Look at this answer" to "{name}'s answer" and back.
3. They see the board again straight away.
4. The banner and "On screens" badge come back after the refresh; Stop showing returns everyone to their own board, untouched.
5. The spotlight ends for everyone.
6. Friendly screens (no room id or token shown); the bad link shows a clear message; the name screen shows only the server's name.

### R1-10 Next Question, Pens Down Timer and Board Pictures
- Steps (iPads in Safari and the app, plus a laptop):
1. Teacher asks a question; students draw, type, pick confidence and mark answered.
2. Teacher presses "Next question", types a new question, adds a picture (choose a file, drag one in, or paste a screenshot), leaves "Start fresh" ticked, sends.
3. Students draw over the picture, then use the eraser across it.
4. Teacher refreshes the dashboard; a student refreshes (Safari) or loses Wi-Fi briefly (app); a new student joins; the server restarts.
5. Teacher edits the question (Edit on the banner) and removes the picture; then sends a question with "Start fresh" unticked.
6. Pens down after… → 2 minutes; students keep working; then Pens down now. Then 30 seconds and let it run out.
7. Download one board and "all boards" with a picture showing; show a board to the class.
- Expected:
1. As before.
2. Every board clears (drawings and typed answers), answered and confidence reset on tiles and devices, Show to class and Pens down end; locks stay. The picture appears behind every board, the same place on every screen, and on the tiles and the banner thumbnail.
3. Ink lines up with the picture on the tiles and large view; the eraser removes ink only.
4. The picture comes back everywhere.
5. The picture goes from every board, the ink stays; without Start fresh the boards are kept.
6. Students see "2:00 Time left" counting down (indigo), the teacher's button "Pens down in m:ss"; pens go down when it ends. The choice is remembered for the Pens down button.
7. Downloads and the shown board include the picture under the ink.

### R1-11 Board Shapes and Rotating the iPad
- Steps (a 10.2" iPad and a 10.9"/11" iPad, in Safari and the app, plus a laptop):
1. Students draw a circle on each iPad (landscape, in the keyboard stand).
2. Teacher looks at the tiles, the large view and a download.
3. A student draws, then turns the iPad to portrait and carries on drawing; then clears; then turns back.
4. Teacher sends a picture; a student on a portrait iPad looks at it.
5. Show a portrait student's board to the class.
- Expected:
1-2. Circles look round on every tile; the wider iPads' tiles have thin margins above and below; downloads have no margins.
3. The drawing keeps its shape on the portrait screen (margins above and below) and on the tile; once cleared, the board fills the portrait screen and the tile shows it upright with margins at the sides; turning back works the same way.
4. The picture isn't stretched on any screen, and the ink lines up with it on the tile.
5. Classmates see the board upright, not stretched.

### R1-12 Whole-Stroke Eraser and Pen Size (web and iPad app)
- Steps (Apple Pencil, in Safari and the app):
1. Write a word letter by letter without lifting within each letter; draw a box in one go and another as four lines; add a circle and an arrow.
2. Choose the eraser and rub quickly across one letter, one side of each box, and the circle; then sweep across several letters at once.
3. Undo, then Redo; Undo again.
4. Tap the eraser again, choose "Just where I rub", and rub out half a line; switch back to Whole strokes.
5. Rest a palm on the screen while erasing (iPad app).
6. Tap the pen again and pick each size; open Colour; open Shapes and change the size there.
7. Erase a lot quickly (many strokes in a few seconds) while the teacher watches the tile.
- Expected:
1-2. Each touched letter, the one-go box, one side of the four-line box, and the circle go completely, here and on the teacher's tile at once; nothing untouched goes; the teacher's picture stays.
3. Undo brings back everything from one sweep exactly as it was (same place, same layering); Redo takes it off again; the tile follows.
4. "Just where I rub" rubs out only where it goes, about a finger wide; the choice is kept after a refresh / relaunch.
5. The palm erases nothing (or what it took comes back when the Pencil lands).
6. Sizes are under the pen (and in Shapes), not in Colour; picking a colour while erasing goes back to the pen.
7. The tile keeps up and the student isn't disconnected (no rate-limit errors).

### R1-13 Clear Bin and Saving a Board Image (web and iPad app)
- Steps:
1. Draw, then tap the bin on the tool rail; Cancel; tap it again and Clear. Switch to typing, type, and use the bin again.
2. Draw on a board with the teacher's picture behind it; More > Download image (Safari) / Save Image to Photos (app). The first time in the app, allow adding photos; try once with it turned off in Settings.
3. Repeat while locked and with Pens down.
- Expected:
1. Nothing is cleared until Clear is pressed; then the board (or typing) clears here and on the teacher's tile.
2. Safari downloads a PNG named after the student and time; the app says "Saved to Photos" and the picture is in Photos, looking like the screen (paper, picture, ink). With Photos off, the app explains how to turn it on; managed iPads may need the school to allow it.
3. The bin is unavailable; saving the image still works.

### R1-14 Reopening a Room After Closing the Tab (teacher)
- Steps:
1. Start a room, have two students draw, then close the dashboard tab (or the whole browser).
2. Open `/teacher` again in the same browser profile (and, with synced profiles, signed in as the same teacher on another computer).
3. Reopen the room from "Your rooms". Then open the dashboard URL in a second tab.
4. Leave room from the More menu.
- Expected:
1. Students carry on drawing while no dashboard is open.
2. The room is listed with when it was last open; on another computer it is listed only if the browser profile syncs site data (otherwise start a new room there).
3. Every board comes back with its ink; the first tab shows "Open in another tab" until Use it here is pressed.
4. The room comes off the list.

### R1-3 Toolbar Popup Stability
- Steps:
1. Repeatedly open/close picker popups.
2. Collapse/expand toolbar while popups are open/closed.
- Expected:
1. No popup orphaning.
2. No stale popup position issues.

## Priority 2 (Pre-Release)

### R2-1 Full Class on the Dashboard
- Steps:
1. Connect 28 students with mixed confidence states, some locked, one offline.
2. Open Boards at each tile size, on a laptop screen and the projector.
- Expected:
1. The top bar and confidence bar stay on one or two rows; nothing overlaps.
2. Labels on tiles stay readable; scrolling the grid stays smooth.

### R2-2 Orientation Change on iPad
- Steps:
1. Rotate iPad between portrait/landscape in student view.
2. Use drawing and pickers after rotation.
- Expected:
1. Canvas and toolbar remain usable.
2. Popups still render above canvas.

### R2-3 School Sign-in (school server, `Auth:Mode` Entra)
- Steps (once IT has registered the app, `docs/DEPLOY-IIS.md`):
1. On a staff laptop already signed in to Microsoft, open WhitePad.
2. Start a room; refresh the dashboard; More → Sign out, then open the dashboard link again.
3. On a school iPad in Safari, scan the QR code (signed in to Microsoft, then not).
4. Join from the iPad app (0.3.0+): Sign in with school account; then leave and open the join link again.
5. Open the start page signed in as a pupil.
- Expected:
1. Signed in with no sign-in page; no staff code asked for.
2. The refresh reopens the room; after signing out, "Sign in to open this room".
3. Signed in: joins straight away under the pupil's real name. Not signed in: the name form with "Sign in with school account".
4. Apple's sign-in sheet shows Microsoft sign-in (or just a confirm when already signed in); the app joins under the pupil's real name. Opening a link again joins straight away; Sign out on the join screen forgets the account.
5. "Only staff can start rooms."

## Quick Smoke Sequence
1. R0-1
2. R0-2
3. R0-3
4. R0-4
5. R0-5
6. R0-6
