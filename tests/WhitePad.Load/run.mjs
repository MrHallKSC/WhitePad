// Load test: simulated classrooms of students all drawing at once, measuring
// how long strokes take to reach the teacher, and the server's CPU and memory.
//
//   node run.mjs                         build + start a local server, run the default scenarios
//   node run.mjs --url https://host      against a running server (no CPU/memory figures)
//   node run.mjs --rooms 3 --students 28 --drawing 10 --duration 60
//   node run.mjs --skip-build
//
// Env: DOTNET (path to dotnet, default "dotnet").
// Each room runs in its own worker thread (teacher + students), so the load
// generator itself is less likely to be the bottleneck; each room reports its
// event-loop lag so you can tell if it was.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const serverDir = path.join(repoRoot, 'src', 'WhitePad.Server');
const artifactsDir = path.join(here, 'artifacts');
const dotnet = process.env.DOTNET ?? 'dotnet';

// Pass/fail thresholds. The project target is under 200 ms from pen to teacher.
const P95_LIMIT_MS = 200;

const argv = process.argv.slice(2);
const flag = name => argv.includes(`--${name}`);
const option = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const custom = ['rooms', 'students', 'drawing'].some(name => option(name, null) !== null);
const durationS = Number(option('duration', 30));
const scenarios = custom
  ? [{
    name: 'Custom',
    rooms: Number(option('rooms', 1)),
    students: Number(option('students', 28)),
    drawing: Number(option('drawing', option('students', 28))),
  }]
  : [
    { name: 'One full class, everyone writing at once', rooms: 1, students: 28, drawing: 28 },
    { name: 'Ten full classes, everyone writing at once', rooms: 10, students: 28, drawing: 28 },
  ];

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// Asks the SignalR hub for a connection (the web front end needn't be built).
async function waitForServer(serverUrl, server, timeoutMs = 60000) {
  const url = `${serverUrl}/hub/whiteboard/negotiate?negotiateVersion=1`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`Server exited early (${server.exitCode}); see artifacts/server.log`);
    try {
      if ((await fetch(url, { method: 'POST' })).ok) return;
    } catch {
      // not up yet
    }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`Server did not start within ${timeoutMs / 1000}s`);
}

// CPU (as % of one core) and resident memory of a local process, from /proc.
function processSampler(pid) {
  if (process.platform !== 'linux') return null;
  const ticksPerSecond = 100; // USER_HZ, 100 on practically every Linux system
  const read = () => {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const cpuTicks = Number(fields[11]) + Number(fields[12]); // utime + stime
    const rssKb = Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0);
    return { at: performance.now(), cpuTicks, rssKb };
  };
  let previous = read();
  const samples = [];
  const timer = setInterval(() => {
    try {
      const current = read();
      const cpu = ((current.cpuTicks - previous.cpuTicks) / ticksPerSecond) /
        ((current.at - previous.at) / 1000) * 100;
      samples.push({ cpu, rssMb: current.rssKb / 1024 });
      previous = current;
    } catch {
      // process gone
    }
  }, 1000);
  return {
    stop() {
      clearInterval(timer);
      if (samples.length === 0) return null;
      return {
        avgCpu: samples.reduce((sum, s) => sum + s.cpu, 0) / samples.length,
        peakCpu: Math.max(...samples.map(s => s.cpu)),
        peakRssMb: Math.max(...samples.map(s => s.rssMb)),
      };
    },
  };
}

const percentile = (sorted, p) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : NaN;

async function runScenario(serverUrl, scenario, serverPid) {
  const warmupMs = 3000;
  const workers = [];
  const ready = [];
  const done = [];

  for (let roomIndex = 0; roomIndex < scenario.rooms; roomIndex++) {
    const worker = new Worker(path.join(here, 'room-worker.mjs'), {
      workerData: {
        serverUrl,
        roomIndex,
        students: scenario.students,
        drawingStudents: Math.min(scenario.drawing, scenario.students),
        durationMs: durationS * 1000,
        warmupMs,
      },
    });
    let resolveReady, resolveDone, reject;
    ready.push(new Promise((res, rej) => { resolveReady = res; reject = rej; }));
    done.push(new Promise((res, rej) => { resolveDone = res; reject = rej; }));
    worker.on('message', message => {
      if (message.type === 'ready') resolveReady();
      else if (message.type === 'done') resolveDone(message);
      else if (message.type === 'failed') reject(new Error(`Room ${message.roomIndex + 1}: ${message.error}`));
    });
    worker.on('error', err => reject(err));
    workers.push(worker);
    // Join rooms one after another: a whole school connecting in the same
    // instant isn't what's being measured here.
    await ready[roomIndex];
  }

  const sampler = serverPid ? processSampler(serverPid) : null;
  for (const worker of workers) worker.postMessage('go');
  const results = await Promise.all(done);
  const usage = sampler?.stop() ?? null;
  await Promise.all(workers.map(w => w.terminate()));

  const latencies = results.flatMap(r => r.latencies).sort((a, b) => a - b);
  const sent = results.reduce((sum, r) => sum + r.sent, 0);
  const received = results.reduce((sum, r) => sum + r.received, 0);
  const errors = results.reduce((sum, r) => sum + r.errors, 0);
  const errorMessages = [...new Set(results.flatMap(r => r.errorMessages))];
  const maxLoopDelay = Math.max(...results.map(r => r.loopDelayP99Ms));

  return {
    ...scenario,
    sent,
    received,
    errors,
    errorMessages,
    batchesPerSecond: sent / durationS,
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    p99: percentile(latencies, 99),
    max: latencies[latencies.length - 1] ?? NaN,
    maxLoopDelay,
    usage,
  };
}

function report(result) {
  const ms = value => `${Number.isFinite(value) ? value.toFixed(0) : '-'} ms`;
  const delivered = result.sent ? (100 * result.received) / result.sent : 0;
  const passed = result.errors === 0 && result.received === result.sent && result.p95 < P95_LIMIT_MS;
  console.log(`\n${passed ? 'PASS' : 'FAIL'}  ${result.name}`);
  console.log(`      ${result.rooms} room(s) x ${result.students} students, ${result.drawing} drawing per room, ${durationS}s`);
  console.log(`      stroke batches: ${result.sent} sent (${result.batchesPerSecond.toFixed(0)}/s), ` +
    `${result.received} reached the teacher (${delivered.toFixed(1)}%)`);
  console.log(`      student -> teacher: median ${ms(result.p50)}, 95% ${ms(result.p95)}, ` +
    `99% ${ms(result.p99)}, worst ${ms(result.max)}  (target 95% < ${P95_LIMIT_MS} ms)`);
  if (result.usage) {
    console.log(`      server: CPU avg ${result.usage.avgCpu.toFixed(0)}% / peak ${result.usage.peakCpu.toFixed(0)}% ` +
      `of one core (${os.cpus().length} cores here), memory peak ${result.usage.peakRssMb.toFixed(0)} MB`);
  }
  console.log(`      load generator event-loop lag (99%, worst room): ${ms(result.maxLoopDelay)}` +
    (result.maxLoopDelay > 50 ? '  <- high: latency figures include the generator being busy' : ''));
  if (result.errors) console.log(`      ${result.errors} send errors: ${result.errorMessages.join('; ')}`);
  return passed;
}

// ---------- main ----------
let serverUrl = option('url', null);
let server = null;

if (!serverUrl) {
  if (!flag('skip-build')) {
    console.log('> dotnet build -c Release');
    const build = spawnSync(dotnet, ['build', '--nologo', '-v', 'q', '-c', 'Release'], { cwd: serverDir, stdio: 'inherit' });
    if (build.status !== 0) process.exit(1);
  }
  const dll = path.join(serverDir, 'bin', 'Release', 'net10.0', 'WhitePad.Server.dll');
  fs.mkdirSync(artifactsDir, { recursive: true });
  const port = await freePort();
  const log = fs.openSync(path.join(artifactsDir, 'server.log'), 'w');
  // Production settings (quiet logging, rooms saved to disk) as deployed.
  server = spawn(dotnet, [dll], {
    cwd: serverDir,
    stdio: ['ignore', log, log],
    env: {
      ...process.env,
      ASPNETCORE_ENVIRONMENT: 'Production',
      ASPNETCORE_URLS: `http://127.0.0.1:${port}`,
      AllowedOrigins__0: `http://127.0.0.1:${port}`,
      Room__StateFile: path.join(artifactsDir, 'rooms.json'),
      DOTNET_NOLOGO: '1',
    },
  });
  serverUrl = `http://127.0.0.1:${port}`;
  await waitForServer(serverUrl, server);
  console.log(`Local server (Release, Production settings) on ${serverUrl}`);
}

let allPassed = true;
try {
  for (const scenario of scenarios) {
    allPassed = report(await runScenario(serverUrl, scenario, server?.pid)) && allPassed;
  }
} catch (err) {
  console.error(err);
  allPassed = false;
} finally {
  server?.kill('SIGTERM');
}

console.log(`\n${allPassed ? 'All scenarios passed' : 'Some scenarios failed'}`);
process.exit(allPassed ? 0 : 1);
