# Changelog

WhitePad uses [semantic versioning](https://semver.org/): MAJOR.MINOR.PATCH.
The version lives in the `VERSION` file and is shown on the teacher screens.
See CLAUDE.md, "Versioning", for when to bump which number.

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
