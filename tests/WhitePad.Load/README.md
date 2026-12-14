# WhitePad load test

Simulated classrooms of students all drawing at once, against a real server.
Measures how long each stroke batch takes from a student sending it to the
teacher dashboard receiving it, whether every batch arrives, and (for a local
server) the server's CPU and memory.

Each simulated student draws like an Apple Pencil in Safari: points at 120 Hz,
sent in batches every 50 ms, 1.5 s strokes with 0.5 s pauses (about 15 batches
a second per student). Each room (one teacher dashboard + its students) runs in
its own worker thread.

## Expected load for ten full classes

**WhitePad 0.22.0 passed on 13 December 2026** (commit `5985d9d`). With all
280 pupils writing, the server used just under one CPU core on average.
Use these figures as a baseline for this workload on comparable hardware.

| Measurement | Observed result |
|---|---:|
| Concurrent WebSocket connections | 290 (280 pupils and 10 teachers) |
| Stroke batches sent in 30 seconds | 124,981 (4,166 per second) |
| Batches received by teachers | 124,981 (100%, zero send errors) |
| Server CPU, average / highest one-second sample | 0.90 / 1.83 cores |
| Server share of four-core capacity, average / peak | 22.5% / 45.8% |
| Peak server resident memory (RSS) | 174 MiB |
| Approximate aggregate loopback traffic | 58.9 Mbit/s |
| Student send to teacher receive, median / 95th / 99th percentile | 1 / 2 / 5 ms |
| Slowest batch | 65 ms |
| Generator event-loop delay, 99th percentile in the slowest room | 12 ms |

### How to interpret the figures

The generator and a separate .NET 10 Release server ran on the same Unraid
host (Intel Core i5-3470S at 2.90 GHz, four cores). The generator connected
each room in turn and then started all ten together. Each pupil wrote for
1.5 seconds and paused for 0.5 seconds, giving about 15 batches per second
on average. The test counted batches for 30 seconds after a three-second
warm-up and allowed two seconds for delivery.

- **CPU and RAM** cover only the server process. The Linux sampler runs
  once per second from the start of warm-up through disconnection. It reports
  100% per busy core, so the reported 90% average and 183% peak are divided
  by four for the whole-processor percentages. The runner labels MiB as MB.
- **Traffic** was estimated separately from the change in Linux
  `/sys/class/net/lo/statistics/tx_bytes` over approximately the measured
  window, multiplied by eight and divided by elapsed seconds and 1,000,000.
  This counts both pupil-to-server and server-to-teacher traffic, plus
  protocol overhead and any unrelated loopback traffic. Adding loopback
  receive bytes would count the same traffic twice. The runner does not
  collect this figure automatically.
- **Timing** starts when a batch is sent and ends when the simulated teacher
  receives it. It excludes pen sampling, batching delay and screen rendering.
  The test used local HTTP/WebSockets and bypassed Cloudflare, IIS, Entra
  sign-in and classroom Wi-Fi. The live test site carried no benchmark traffic.

The run covers ordinary drawing with one teacher per room. Longer lessons,
simultaneous joins, picture uploads, replay after reconnects and **Show to
class** can change the load. Measure these separately before sizing a school
rollout. Suggested follow-ups are a 60-minute run at ten rooms, separate
20- and 30-room tests, and a pilot with physical iPads on school Wi-Fi.

## Run

```bash
cd tests/WhitePad.Load
npm ci                                    # once
npm test                                  # build + start a local server, default scenarios
# Repeat the ten-class workload on a local Linux host with quiet logging
env Logging__LogLevel__Default=Warning 'Logging__LogLevel__Microsoft.AspNetCore.SignalR=Warning' \
  node run.mjs --rooms 10 --students 28 --drawing 28 --duration 30
node run.mjs --url https://your.server    # against a running server (no CPU/memory figures)
WHITEPAD_STAFF_CODE=... node run.mjs --url https://your.server   # if that server needs a staff code
node run.mjs --rooms 3 --students 28 --drawing 10 --duration 60
```

Default scenarios (30 s each): one full class (28 students) all writing at
once, and ten full classes all writing at once. A scenario passes with zero
send errors, matching sent and received counts and a 95th percentile below 200 ms.
`DOTNET` sets the dotnet executable; the local server log is in
`artifacts/server.log`.

Generator delays can increase measured latency. Check the event-loop delay
before attributing slow delivery to the server. Against a remote server,
latency includes the network both ways (the generator plays both students
and teacher). Remote tests create rooms and need a test server that permits
staff-code or open room creation and anonymous student joins.

## Historical results (2026-12-12, version 0.6.0)

| Scenario | Batches/s | Delivered | Median | 95% | 99% | Worst | Server CPU (avg / peak of one core) | Memory peak |
|---|---|---|---|---|---|---|---|---|
| 1 class x 28, local | 417 | 100% | 1 ms | 1 ms | 1 ms | 10 ms | 25% / 85% | 146 MB |
| 10 classes x 28, local | 4164 | 100% | 0 ms | 1 ms | 3 ms | 196 ms | 85% / 116% | 267 MB |
| 1 class x 28, via Cloudflare to the Unraid server | 413 | 100% | 16 ms | 18 ms | 22 ms | 93 ms | - | - |

Local runs were on the Unraid server (4 cores visible), generator and server
on the same machine. Real-world latency adds the classroom Wi-Fi.
