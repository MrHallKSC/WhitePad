# WhitePad load test

Simulated classrooms of students all drawing at once, against a real server.
Measures how long each stroke batch takes from a student sending it to the
teacher dashboard receiving it, whether every batch arrives, and (for a local
server) the server's CPU and memory.

Each simulated student draws like an Apple Pencil in Safari: points at 120 Hz,
sent in batches every 50 ms, 1.5 s strokes with 0.5 s pauses (about 15 batches
a second per student). Each room (one teacher dashboard + its students) runs in
its own worker thread.

## Run

```bash
cd tests/WhitePad.Load
npm ci                                    # once
npm test                                  # build + start a local server, default scenarios
node run.mjs --url https://your.server    # against a running server (no CPU/memory figures)
WHITEPAD_STAFF_CODE=... node run.mjs --url https://your.server   # if that server needs a staff code
node run.mjs --rooms 3 --students 28 --drawing 10 --duration 60
```

Default scenarios (30 s each): one full class (28 students) all writing at
once, and ten full classes all writing at once. A scenario passes when every
batch reaches the teacher and 95% arrive within 200 ms (the project target).
`DOTNET` sets the dotnet executable; the local server log is in
`artifacts/server.log`.

The figures include the load generator's own work. Each room reports its
event-loop lag; if that is high, the generator (not the server) was the
bottleneck. Against a remote server, latency includes the network both ways
(the generator plays both students and teacher).

## Results (2026-12-12, version 0.6.0)

| Scenario | Batches/s | Delivered | Median | 95% | 99% | Worst | Server CPU (avg / peak of one core) | Memory peak |
|---|---|---|---|---|---|---|---|---|
| 1 class x 28, local | 417 | 100% | 1 ms | 1 ms | 1 ms | 10 ms | 25% / 85% | 146 MB |
| 10 classes x 28, local | 4164 | 100% | 0 ms | 1 ms | 3 ms | 196 ms | 85% / 116% | 267 MB |
| 1 class x 28, via Cloudflare to the Unraid server | 413 | 100% | 16 ms | 18 ms | 22 ms | 93 ms | - | - |

Local runs were on the Unraid server (4 cores visible), generator and server
on the same machine. Real-world latency adds the classroom Wi-Fi.
