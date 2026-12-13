// Builds the app, starts the server on a free local port, runs the browser
// suites against it, then stops the server.
//
//   node run.mjs [--skip-build] [--headed]
//
// Env: DOTNET (path to the dotnet executable, default "dotnet").
// The server log is written to artifacts/server.log.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runReconnectSuite } from './reconnect.e2e.mjs';
import { runSignInSuite } from './signin.e2e.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const webDir = path.join(repoRoot, 'src', 'WhitePad.Web');
const serverDir = path.join(repoRoot, 'src', 'WhitePad.Server');
const artifactsDir = path.join(here, 'artifacts');

const args = new Set(process.argv.slice(2));
const skipBuild = args.has('--skip-build');
const headed = args.has('--headed');
const dotnet = process.env.DOTNET ?? 'dotnet';
const isWindows = process.platform === 'win32';

// Short grace period so the "student gone too long" scenario takes seconds.
const GRACE_SECONDS = 8;

function runOrThrow(command, commandArgs, cwd) {
  console.log(`> ${command} ${commandArgs.join(' ')}`);
  const result = spawnSync(command, commandArgs, { cwd, stdio: 'inherit', shell: isWindows });
  if (result.status !== 0) throw new Error(`Command failed: ${command} ${commandArgs.join(' ')}`);
}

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

async function waitForServer(url, server, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`Server exited early with code ${server.exitCode}; see artifacts/server.log`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`Server did not respond at ${url} within ${timeoutMs / 1000}s`);
}

if (!skipBuild) {
  runOrThrow('npm', ['run', 'build'], webDir);
  runOrThrow(dotnet, ['build', '--nologo', '-v', 'q', '-c', 'Debug'], serverDir);
}

const serverDll = path.join(serverDir, 'bin', 'Debug', 'net10.0', 'WhitePad.Server.dll');
if (!fs.existsSync(serverDll) || !fs.existsSync(path.join(serverDir, 'wwwroot', 'index.html'))) {
  console.error('Server build or frontend build (wwwroot) missing. Run without --skip-build.');
  process.exit(1);
}

fs.mkdirSync(artifactsDir, { recursive: true });
const serverLog = fs.openSync(path.join(artifactsDir, 'server.log'), 'w');
const signInServerLog = fs.openSync(path.join(artifactsDir, 'server-signin.log'), 'w');
const port = await freePort();
const signInPort = await freePort();

// Saved rooms (Room:StateFile), so the restart scenario can bring them back.
const stateFile = path.join(artifactsDir, 'rooms.json');
fs.rmSync(stateFile, { force: true });
const signInStateFile = path.join(artifactsDir, 'rooms-signin.json');
fs.rmSync(signInStateFile, { force: true });
// Board pictures are saved beside the rooms file.
fs.rmSync(path.join(artifactsDir, 'pictures'), { recursive: true, force: true });

// Run the built dll directly (one process, simple to stop). The Development
// profile pins Kestrel to https://localhost:5001, so override that endpoint.
function spawnServer(serverPort, log, env) {
  return spawn(dotnet, [serverDll], {
    cwd: serverDir,
    stdio: ['ignore', log, log],
    env: {
      ...process.env,
      ASPNETCORE_ENVIRONMENT: 'Development',
      Kestrel__Endpoints__Https__Url: `http://127.0.0.1:${serverPort}`,
      Logging__LogLevel__Default: 'Warning',
      'Logging__LogLevel__Microsoft.AspNetCore.SignalR': 'Warning',
      DOTNET_NOLOGO: '1',
      DOTNET_CLI_TELEMETRY_OPTOUT: '1',
      ...env,
    },
  });
}

function startServer() {
  return spawnServer(port, serverLog, {
    Room__StudentDisconnectGraceSeconds: String(GRACE_SECONDS),
    Room__StateFile: stateFile,
    // Rooms need a staff code, as on a public server (the suite enters it).
    Room__StaffCode: 'e2e-staff-code',
  });
}

// A second server with school sign-in on (the development stand-in). It has a
// staff code too, which sign-in replaces.
function startSignInServer() {
  return spawnServer(signInPort, signInServerLog, {
    Auth__Mode: 'Dev',
    Room__StateFile: signInStateFile,
    Room__StaffCode: 'e2e-staff-code',
  });
}

let server = startServer();

// Stops the server the way Docker does (SIGTERM, so it saves its rooms) and
// starts a new one on the same port.
async function restartServer() {
  const exited = new Promise(resolve => server.once('exit', resolve));
  server.kill('SIGTERM');
  await exited;
  if (!fs.existsSync(stateFile)) throw new Error('Server stopped without saving its rooms');
  server = startServer();
  await waitForServer(`http://127.0.0.1:${port}/teacher`, server);
}

let passed = false;
try {
  await waitForServer(`http://127.0.0.1:${port}/teacher`, server);
  console.log(`Server up on port ${port}\n`);
  passed = await runReconnectSuite({ serverPort: port, graceSeconds: GRACE_SECONDS, restartServer: isWindows ? null : restartServer, headed });
} catch (err) {
  console.error(err);
} finally {
  server.kill();
}

const signInServer = startSignInServer();
try {
  await waitForServer(`http://127.0.0.1:${signInPort}/teacher`, signInServer);
  passed = (await runSignInSuite({ serverPort: signInPort, headed })) && passed;
} catch (err) {
  console.error(err);
  passed = false;
} finally {
  signInServer.kill();
}

process.exit(passed ? 0 : 1);
