// Runs the iPad hub client's integration tests against a real WhitePad server.
//
//   node IntegrationTests/harness.mjs            (from src/WhitePad.iPad)
//
// Builds and starts the server on a free port, creates a room, and puts a TCP
// proxy in front of it that the Swift tests control over HTTP to simulate
// Wi-Fi trouble:
//   POST /drop       close every connection and refuse new ones
//   POST /blackhole  keep connections open but stop forwarding (silent Wi-Fi loss)
//   POST /restore    back to normal
// Then runs `swift test --filter IntegrationTests` with the details in env vars.
// Env: DOTNET (default "dotnet"), SWIFT_TEST_ARGS (extra args for swift test).
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(here, '..');
const serverDir = path.resolve(here, '../../WhitePad.Server');
const dotnet = process.env.DOTNET ?? 'dotnet';

const freePort = () => new Promise(resolve => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});

const build = spawnSync(dotnet, ['build', '--nologo', '-v', 'q', '-c', 'Debug'], { cwd: serverDir, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

const serverPort = await freePort();
const server = spawn(dotnet, [path.join(serverDir, 'bin/Debug/net10.0/WhitePad.Server.dll')], {
  cwd: path.join(serverDir, 'bin/Debug/net10.0'),
  env: {
    ...process.env,
    ASPNETCORE_ENVIRONMENT: 'Production',
    Kestrel__Endpoints__Https__Url: `http://127.0.0.1:${serverPort}`,
    Room__StudentDisconnectGraceSeconds: '60',
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const stopAll = code => { server.kill(); process.exit(code); };

const base = `http://127.0.0.1:${serverPort}`;
for (let i = 0; ; i++) {
  try { await fetch(`${base}/hub/whiteboard/negotiate?negotiateVersion=1`, { method: 'POST' }); break; }
  catch { if (i > 100) { console.error('Server did not start'); stopAll(1); } await new Promise(r => setTimeout(r, 200)); }
}

// Create a room over the raw SignalR JSON protocol (the teacher side).
const RS = '\x1e';
const room = await new Promise((resolve, reject) => {
  fetch(`${base}/hub/whiteboard/negotiate?negotiateVersion=1`, { method: 'POST' }).then(r => r.json()).then(neg => {
    const ws = new WebSocket(`ws://127.0.0.1:${serverPort}/hub/whiteboard?id=${neg.connectionToken}`);
    ws.onopen = () => ws.send(JSON.stringify({ protocol: 'json', version: 1 }) + RS);
    ws.onmessage = e => {
      for (const record of String(e.data).split(RS).filter(Boolean)) {
        const msg = JSON.parse(record);
        if (record === '{}') ws.send(JSON.stringify({ type: 1, invocationId: '1', target: 'CreateRoom', arguments: ['iPad integration'] }) + RS);
        if (msg.type === 3 && msg.invocationId === '1') { resolve(msg.result); }
      }
    };
    ws.onerror = reject;
  }, reject);
});

// Controllable TCP proxy.
let mode = 'normal';
const sockets = new Set();
const proxy = net.createServer(client => {
  if (mode === 'drop') { client.destroy(); return; }
  const upstream = net.connect(serverPort, '127.0.0.1');
  const pair = { client, upstream };
  sockets.add(pair);
  const forward = (from, to) => from.on('data', chunk => { if (mode === 'normal') to.write(chunk); });
  forward(client, upstream);
  forward(upstream, client);
  const close = () => { sockets.delete(pair); client.destroy(); upstream.destroy(); };
  client.on('close', close).on('error', close);
  upstream.on('close', close).on('error', close);
});
const proxyPort = await freePort();
await new Promise(r => proxy.listen(proxyPort, '127.0.0.1', r));

const control = http.createServer((req, res) => {
  const wanted = req.url.slice(1);
  if (['drop', 'blackhole', 'restore'].includes(wanted)) {
    mode = wanted === 'restore' ? 'normal' : wanted;
    if (wanted === 'drop') for (const { client, upstream } of sockets) { client.destroy(); upstream.destroy(); }
    res.end(mode);
  } else { res.statusCode = 404; res.end(); }
});
const controlPort = await freePort();
await new Promise(r => control.listen(controlPort, '127.0.0.1', r));

const extra = (process.env.SWIFT_TEST_ARGS ?? '').split(' ').filter(Boolean);
const swift = spawn('swift', ['test', '--filter', 'IntegrationTests', ...extra], {
  cwd: packageDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    WHITEPAD_IT_SERVER: `http://127.0.0.1:${proxyPort}`,
    WHITEPAD_IT_CONTROL: `http://127.0.0.1:${controlPort}`,
    WHITEPAD_IT_ROOM: room.roomId,
    WHITEPAD_IT_TOKEN: room.joinToken,
  },
});
swift.on('exit', code => { proxy.close(); control.close(); stopAll(code ?? 1); });
