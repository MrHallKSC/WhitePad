# iPad app changelog

The iPad app's version is `MARKETING_VERSION` in
`WhitePad.iPad.xcodeproj` (all build configurations), shown in the app in the
More (⋯) menu on the drawing screen and on the join screen. It is versioned separately
from the server and web app (`VERSION`, `CHANGELOG.md` at the repo root);
before 0.1.0 its changes were recorded there. See CLAUDE.md, "Versioning".

## [0.10.0] - 2026-12-14

- Clear board is a bin on the tool rail (it clears the typed answer when
  typing), no longer in the More menu. It still asks first.
- Save Image to Photos (More menu): adds a picture of the board as it looks on
  screen (or the typed answer) to the photo library. Asks only for permission
  to add photos (`NSPhotoLibraryAddUsageDescription`);
  `Features/Whiteboard/BoardImageSaver.swift`. Demo scene `clear` for the CI
  screenshots.

## [0.9.0] - 2026-12-14

- The eraser takes off whole strokes: touch any part of a line and all of it
  goes, shapes too, here and on the teacher's tile. Undo puts back everything
  one sweep took off, where it was; a palm that starts erasing before the
  Pencil lands puts it all back. Tap the eraser in use for "Just where I rub"
  (the old eraser, now a fixed 20 pt wide); the choice is kept on the iPad.
  `Models/BoardHistory.swift`, `Models/EraserHitTest.swift` (same as the web app).
- Pen size moves to the pen: tap the pen in use to choose it (also in the
  Shapes panel). The colour button now has colours only. Demo scenes `pen` and
  `eraser` for the CI screenshots.
- The tools no longer fade while drawing (students didn't like it): they stay
  on screen. The "Fade Tools While Drawing" switch is gone from More, and so
  is the `inking` demo scene.

## [0.8.2] - 2026-12-14

- Store new school sign-in tokens in Keychain with `WhenUnlockedThisDeviceOnly`
  accessibility so they stay encrypted while an iPad is locked, without caching
  transient locked-device read errors as signed-out.
- Protect active drawing sessions from malformed or unapproved external
  `whitepad://` links, and cleanly close the previous session and WebSocket
  when switching rooms via a valid deep link.
- Encode and decode SignalR hub messages in a single pass with a reused
  `JSONEncoder`, eliminating intermediate `JSONValue` round-trips on the main
  actor.

## [0.8.1] - 2026-12-14

- Speed up 120Hz Apple Pencil drawing: cache school accounts in memory instead
  of reading Keychain on every frame, isolate live drawing state from the
  whiteboard chrome, cache committed ink in an offscreen Retina bitmap, batch
  dotted paper and constant-width stroke segments, pre-decode and release
  teacher pictures cleanly, and isolate Show to class board updates.
- Erasing on lined, dotted or squared paper now leaves the paper pattern
  intact on the iPad, matching the web app.
- Validate teacher picture IDs as single path segments and enforce HTTP 200,
  JPEG/PNG content type, timeout, and a 5 MiB size limit when fetching
  pictures.

## [0.8.0] - 2026-12-13

- Accept only approved HTTPS servers, configured by school IT. Unmanaged
  iPads default to the Unraid test server.
- Sign out on the join screen or in More. Server 0.22.0 also revokes that
  app session. Revoked sessions stop reconnecting and require sign-in again.

## [0.7.0] - 2026-12-13

### Changed
- Turning the iPad round mid-answer keeps your drawing's shape: the board is
  fitted onto the screen, with margins, instead of being stretched. An empty
  board takes the shape of the screen.
- The teacher sees your board at its real shape (server 0.19.0 or later),
  and the teacher's picture is fitted to it without stretching.
- Show to class shows a classmate's board at its own shape.

## [0.6.0] - 2026-12-13

### Added
- Pictures behind the board (server 0.18.0 or later): when the teacher sends
  a picture with a question, it appears behind your ink, lined up with the
  teacher's view. The eraser only removes your ink. It also shows behind a
  classmate's board in Show to class.
- Pens down timer: longer countdowns (up to 5 minutes) show "Time left" with
  minutes and seconds.
- Next question: when the teacher starts fresh, your board clears and your
  confidence and answered marks reset.
- Demo scenes `picture` and `timer` for the CI screenshots.

## [0.5.0] - 2026-12-13

### Added
- Show to class (server 0.17.0 or later): when the teacher shows a
  classmate's board, it fills the screen, live, with "Look at this answer" (or
  their name, if the teacher shows it). Drawing and typing wait until the
  teacher stops showing it; your own board is untouched. If your board is the
  one shown, a "Your board is on everyone's screen" card appears and you carry
  on working.

### Changed
- New join screens. Paste the join link (with a Paste button) and Continue,
  then type your name, or sign in with your school account when the school
  has sign-in on, and Join, all on one card. The room id and join token are no
  longer shown, only the server's name, and "Use a different link" goes back.
- Board drawing code moved into `BoardDrawing.swift`, shared by the drawing
  screen and the spotlight view.
- CI screenshots now include the join screens (`join`, `join-name`) and the
  spotlight view.

## [0.4.0] - 2026-12-13

### Added
- Typed answers: a "Type your answer" (keyboard) button on the tool rail
  switches between drawing and typing (Scribble with the Pencil works too).
  The answer goes to the teacher's tile as you type. It is kept when you
  switch back to drawing, and resent after reconnects. Clear empties it while
  typing.
- Pens down (server 0.16.0 or later): when the teacher puts pens down, nothing
  can be drawn, typed or tapped. The answer stays readable, with a "Pens down
  · Eyes on your teacher" card at the bottom. If the teacher has the countdown
  on, a "Pens down soon" card counts down first and you can keep working.
- Demo scenes for the CI screenshots: `typing`, `countdown`, `pens-down`.

## [0.3.0] - 2026-12-13

### Added
- Sign in with school account (Microsoft), on servers that have school
  sign-in switched on (server 0.15.0 or later). The join screen offers "Sign
  in with school account", which opens the sign-in in Apple's sign-in sheet.
  After that the iPad remembers the account (in the keychain, for 30 days)
  and joins rooms straight away under the pupil's name, with nothing to type.
  Sign out is on the join screen. With sign-in off, as on the test server,
  joining is unchanged: type a name and join.

## [0.2.1] - 2026-12-13

### Changed
- The paper fills the whole screen, under the status bar too.

## [0.2.0] - 2026-12-13

### Changed
- New drawing screen built for iOS 26 (Liquid Glass): a slim tool rail on the
  left (pen, eraser, shapes, colour and size, undo, redo, page) with panels
  that open beside it; confidence and a More menu (clear board, settings,
  leave room, version) in the top-right corner.
- The controls fade while the Pencil is on the page and come back a moment
  after it lifts. The rail can be folded away to one small button.
- Buff paper is the same shade as on the web app.

### Added
- More paper colours: yellow, blue, green, pink, lilac and grey (coloured-overlay
  tints for visual stress), as well as white and buff.
- Apple Pencil: double-tap follows the iPad's Pencil setting (switch to the
  eraser, back to the last tool, or show colours); squeeze on Apple Pencil Pro
  shows or hides the tools.
- Left-handed layout (tools on the right) and an option to stop the controls
  fading, in the More menu and remembered on the iPad.
- VoiceOver labels and selected states on every control; follows Reduce
  Motion and Reduce Transparency.
- Demo board for screenshots (`WHITEPAD_DEMO`), used by CI to save simulator
  screenshots of the drawing screen.

## [0.1.2] - 2026-12-12

### Changed
- If the teacher makes a new join code (server 0.9.0), the app picks it up
  when it reconnects, so rejoining after a long drop still works.

## [0.1.1] - 2026-12-12

### Removed
- Leftover waiting-room code (the app already went straight to the canvas).
  Works with server 0.7.1 and older servers alike.

## [0.1.0] - 2026-12-12

### Added
- First numbered version. The version is shown at the bottom of the tools
  panel and on the join screen.
