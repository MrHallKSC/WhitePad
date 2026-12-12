# iPad app changelog

The iPad app's version is `MARKETING_VERSION` in
`WhitePad.iPad.xcodeproj` (all build configurations), shown in the app at the
bottom of the tools panel and on the join screen. It is versioned separately
from the server and web app (`VERSION`, `CHANGELOG.md` at the repo root);
before 0.1.0 its changes were recorded there. See CLAUDE.md, "Versioning".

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
