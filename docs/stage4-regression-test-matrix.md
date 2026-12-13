# Stage 4 Regression Test Matrix

## Purpose
Lock down join, lock-state, viewer-sync, iPad input, and iOS overlay regressions.

Last updated: December 12, 2026 (waiting room removed in 0.7.1; students join straight onto the canvas)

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
- Preconditions: teacher has clicked Lock All Students.
- Steps:
1. A new student joins.
2. Teacher clicks Unlock All Students.
- Expected:
1. The new student starts locked (overlay shown, no drawing).
2. They can draw after unlock.

### R0-3 Lock All Is Classroom Freeze (Not Waiting Room)
- Preconditions: student already in drawing mode.
- Steps:
1. Teacher clicks Lock All Students.
2. Teacher clicks Unlock All Students.
- Expected:
1. Student remains on drawing page with work visible.
2. Overlay/lock warning shown.
3. Drawing edits, toolbar actions, undo/redo/clear/confidence are blocked while locked.
4. Interaction resumes after unlock.

### R0-4 Viewer Sync When Teacher Starts in Join Mode
- Preconditions: teacher remains in Join Mode.
- Steps:
1. Student draws several strokes/shapes.
2. Teacher switches to Viewer Mode.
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
1. With students in the room, teacher clicks New join code (Join Mode).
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

### R1-6 Drawing Screen (tool rail, fading, paper colours)
- Steps (Safari and the iPad app, landscape and portrait):
1. Draw a long stroke that passes under the tool rail and the top-right buttons.
2. Open each panel (shapes, colour and size, page) and the More menu; pick options.
3. Choose each paper colour with Dots, Lines and Squares.
4. Turn on Left-handed layout; fold the rail away and back.
5. iPad app: double-tap the Pencil (with Settings > Apple Pencil on "Switch between current tool and eraser"); squeeze on a Pencil Pro.
6. VoiceOver on: move through the rail and panels.
- Expected:
1. Controls fade while the Pencil is down and the stroke isn't interrupted; they come back about a second after lifting.
2. Panels open beside their button, stay on screen and close when drawing starts.
3. The teacher tile shows the same paper colour and pattern.
4. Rail moves to the right; folding it leaves one small button; choices are kept after a refresh / relaunch.
5. Double-tap swaps pen and eraser; squeeze shows or hides the tools.
6. Every control is read out with its name and whether it is selected.

### R1-3 Toolbar Popup Stability
- Steps:
1. Repeatedly open/close picker popups.
2. Collapse/expand toolbar while popups are open/closed.
- Expected:
1. No popup orphaning.
2. No stale popup position issues.

## Priority 2 (Pre-Release)

### R2-1 Multi-Student Confidence Summary Layout
- Steps:
1. Connect 6+ students with mixed confidence states.
2. Open viewer mode.
- Expected:
1. Confidence summary remains in header between room info and back button.
2. Student grid and controls do not overlap.

### R2-2 Orientation Change on iPad
- Steps:
1. Rotate iPad between portrait/landscape in student view.
2. Use drawing and pickers after rotation.
- Expected:
1. Canvas and toolbar remain usable.
2. Popups still render above canvas.

## Quick Smoke Sequence
1. R0-1
2. R0-2
3. R0-3
4. R0-4
5. R0-5
6. R0-6
