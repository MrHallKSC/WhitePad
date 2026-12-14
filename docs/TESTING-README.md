# WhitePad Testing Guide

This document describes the automated and manual tests in WhitePad, what they cover, and how to run them.

## Contents

1. Automated Tests
2. Manual Tests
3. CI (GitHub Actions)
4. Troubleshooting

---

## 1. Automated Tests

### Server and web

From the repository root, run the server tests and the web unit tests.

```bash
dotnet test tests/WhitePad.Server.Tests/WhitePad.Server.Tests.csproj
cd src/WhitePad.Web
npm ci
npm test
```

- **Server (xUnit)** covers room state and recovery, access controls, signed-in
  student resume, live session revocation, board validation and classroom commands.
- **Web (Vitest)** covers stroke batching and rendering, board storage and
  proportions, typed answers, dashboard preferences, downloads and account helpers.
- **Browser (Playwright)** checks reconnects, refreshes, server restarts, teacher
  controls and switching accounts using local servers. Follow the
  [browser setup](../tests/WhitePad.E2E/README.md) and run `npm test` in
  `tests/WhitePad.E2E`.

On Windows, `./scripts/run-tests.ps1` runs server and web unit tests. Add
`-E2E` for the browser suite after installing Chromium.

### Native iPad

Run `swift test` in `src/WhitePad.iPad` with Swift 6.1 or later for non-UI
tests. The macOS integration harness (`node IntegrationTests/harness.mjs`)
tests the Swift hub client against a local WhitePad server with simulated
Wi-Fi loss. Xcode simulator tests cover the app build and generate screenshots.

### Load and delivery

Run `npm ci` and `npm test` in `tests/WhitePad.Load` for the one- and
ten-class scenarios. To repeat only the ten-class run and interpret CPU,
memory and traffic, follow the [benchmark instructions](../tests/WhitePad.Load/README.md).
The default test starts its own local server. It does not use the public site.

The 0.22.0 run delivered all 124,981 batches with a 95th percentile of 2 ms.
A pass requires zero send errors, matching sent and received counts and a 95th
percentile below 200 ms. Teacher connections receive messages without drawing
the tiles, so check visible latency and frame rate on real teacher hardware.

### Verification on 13–14 December 2026

For server **0.23.0** and iPad app **0.8.1** (14 December 2026), **228** server
tests and **109** web tests passed locally, the web production build succeeded,
and the Linux Swift run passed **147** tests (with three platform/integration
skips).

For server **0.22.0** and iPad app **0.8.0** (13 December 2026), 222 server
tests, 105 web tests and 33 browser scenarios (25 classroom, eight sign-in)
passed locally, and the Xcode simulator and macOS hub integration jobs passed
in CI.

The live [Unraid test site](https://whiteboard.mrhall.dev/health) reported
0.22.0 (commit `5985d9d`). All ten SignalR pings through Cloudflare returned,
with an 18 ms median from the test host. That check used one connection
without a room. The ten-class benchmark ran separately on loopback.

---

## 2. Manual Tests

Use the [Stage 4 regression matrix](stage4-regression-test-matrix.md) for
QR join straight to the board, classroom locks, teacher sync and Pencil input.
Exercise Safari and the native iPad app, including rotation, backgrounding,
Wi-Fi loss and reconnects. On the school network, run `/check` on a pupil's
device and verify the [school sign-in and revocation workflow](DEPLOY-IIS.md#managed-ipads-and-revocation).

---

## 3. CI (GitHub Actions)

| Workflow | Coverage | Schedule |
|---|---|---|
| [CI](../.github/workflows/ci.yml) | Server and web unit tests, plus PR version checks | Push and pull request |
| [E2E](../.github/workflows/e2e.yml) | Browser and load tests in separate jobs | Nightly at 03:00 UTC and on demand |
| [iPad](../.github/workflows/ipad.yml) | SwiftPM, simulator and live hub integration | Relevant changes and on demand |
| [Docker](../.github/workflows/docker.yml) | Container smoke test on relevant PRs, image publication on pushes to main | Pull request and push to main |

---

## 4. Troubleshooting

### Backend tests fail to restore
- Ensure the .NET 10 SDK is installed.
- Run `dotnet --info` to verify.

### Frontend tests fail to install or run
- Ensure Node.js 20+ is installed.
- Run `node -v` and `npm -v`.
- If dependencies are missing, run:
  ```bash
  cd src/WhitePad.Web
  npm install
  ```

### Test failures around floating-point values
- Some canvas math uses floating-point values. Assertions may need `toBeCloseTo` instead of strict equality.
