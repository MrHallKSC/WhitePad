# WhitePad browser tests

End-to-end tests that drive real browsers (Playwright, headless Chromium)
against a locally started server. They cover what unit tests cannot: students
and the teacher losing their network, refreshing, and staying away longer than
the disconnect grace period.

## Run

```bash
cd src/WhitePad.Web && npm ci            # once: frontend deps (the runner builds it)
cd ../../tests/WhitePad.E2E
npm ci                                   # once
npx playwright install chromium          # once (~130 MB)
npm test                                 # build frontend + server, run suites
```

- `node run.mjs --skip-build` reuses the existing `wwwroot` and server build.
- `npm run test:headed` shows the browsers.
- Set `DOTNET=/path/to/dotnet` if `dotnet` is not on your PATH.
- The server log goes to `artifacts/server.log`.

## How it works

`run.mjs` starts the server on a free port over plain HTTP, with
`Room:StudentDisconnectGraceSeconds` shortened to 8s, and runs the suites.
Each browser connects through its own small TCP proxy, which the tests cut and
restore to simulate one device losing Wi-Fi. (Chromium's offline mode is not
used: it does not reliably close WebSockets that are already open.)

Teacher-tile assertions read the tile canvas pixels, so "the drawing is still
there" means actual ink on the teacher's screen.

In CI this runs nightly and on demand (`.github/workflows/e2e.yml`), not on
every push.
