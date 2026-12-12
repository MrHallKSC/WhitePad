// One simulated classroom, run in its own worker thread: a teacher dashboard
// connection plus N students drawing. Reports how long each stroke batch took
// from the student sending it to the teacher receiving it.
//
// Drawing model (per drawing student), close to a real Apple Pencil in Safari:
// points sampled at 120 Hz, sent in batches every 50 ms (as the web app does),
// strokes of ~1.5 s with ~0.5 s pauses between them.
import { parentPort, workerData } from 'node:worker_threads';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import * as signalR from '@microsoft/signalr';

const { serverUrl, roomIndex, students, drawingStudents, durationMs, warmupMs } = workerData;
const hubUrl = `${serverUrl}/hub/whiteboard`;

const BATCH_INTERVAL_MS = 50;
const POINT_INTERVAL_MS = 1000 / 120;
const STROKE_MS = 1500;
const PAUSE_MS = 500;

const latencies = [];
let sent = 0;
let received = 0;
let errors = 0;
const errorMessages = new Set();
// Only batches sent inside the measured window (after warm-up) are counted,
// by the send time stamped on their last point, on both sides.
const inWindow = sentAt => sentAt >= warmupMs && sentAt < warmupMs + durationMs;

function connect() {
  return new signalR.HubConnectionBuilder()
    .withUrl(hubUrl, { transport: signalR.HttpTransportType.WebSockets, skipNegotiation: true })
    .configureLogging(signalR.LogLevel.None)
    .build();
}

function noteError(err) {
  errors++;
  if (errorMessages.size < 5) errorMessages.add(String(err?.message ?? err));
}

// Wall-clock milliseconds; teacher and students share this thread's clock.
const now = () => performance.timeOrigin + performance.now();

async function main() {
  const teacher = connect();
  teacher.on('receiveStrokeBatch', batch => {
    const last = batch.points[batch.points.length - 1];
    if (last?.timestamp == null || !inWindow(last.timestamp)) return;
    received++;
    latencies.push(now() - (startedAt + last.timestamp));
  });
  // Events the dashboard receives that this test doesn't need.
  for (const event of ['participantJoined', 'participantLeft', 'participantConnectionChanged',
    'questionChanged', 'resyncRequested', 'confidenceChanged', 'studentLocked']) {
    teacher.on(event, () => {});
  }
  await teacher.start();
  // Against a server with a staff code (Room:StaffCode), set WHITEPAD_STAFF_CODE.
  const staffCode = process.env.WHITEPAD_STAFF_CODE;
  const room = staffCode
    ? await teacher.invoke('CreateRoomWithCode', `Load test room ${roomIndex + 1}`, staffCode)
    : await teacher.invoke('CreateRoom', `Load test room ${roomIndex + 1}`);
  await teacher.invoke('JoinRoomAsTeacher', room.roomId, room.teacherToken);

  const studentConnections = [];
  for (let i = 0; i < students; i++) {
    const conn = connect();
    for (const event of ['resyncRequested', 'studentLocked', 'questionChanged', 'boardCleared', 'kicked']) {
      conn.on(event, () => {});
    }
    await conn.start();
    const joined = await conn.invoke('JoinRoomAsStudent', room.roomId, room.joinToken, `Student ${i + 1}`);
    if (!joined.success) throw new Error(`Student ${i + 1} could not join: ${joined.error}`);
    studentConnections.push(conn);
  }

  parentPort.postMessage({ type: 'ready' });
  await new Promise(resolve => parentPort.once('message', resolve)); // 'go'

  // If this thread's own event loop lags, measured latency includes it: report it.
  const loopDelay = monitorEventLoopDelay({ resolution: 10 });
  loopDelay.enable();
  const startedAt0 = now();
  startedAt = startedAt0;
  const stopAt = startedAt0 + warmupMs + durationMs;

  const drawers = studentConnections.slice(0, drawingStudents).map((conn, i) =>
    drawLoop(conn, i, stopAt));
  await Promise.all(drawers);

  // Let in-flight batches arrive before counting.
  await new Promise(r => setTimeout(r, 2000));

  await Promise.all([teacher, ...studentConnections].map(c => c.stop().catch(() => {})));
  parentPort.postMessage({
    type: 'done',
    roomIndex,
    latencies,
    sent,
    received,
    errors,
    errorMessages: [...errorMessages],
    loopDelayP99Ms: loopDelay.percentile(99) / 1e6,
  });
}

let startedAt = 0;

async function drawLoop(conn, studentIndex, stopAt) {
  // Stagger students so they don't all send on the same tick.
  await new Promise(r => setTimeout(r, Math.random() * BATCH_INTERVAL_MS));
  let strokeNumber = 0;
  const row = (studentIndex % 10) / 10;

  while (now() < stopAt) {
    const strokeId = `load-${roomIndex}-${studentIndex}-${strokeNumber++}`;
    const strokeStart = now();
    let pending = [];
    let lastPointAt = strokeStart;

    while (now() - strokeStart < STROKE_MS && now() < stopAt) {
      await new Promise(r => setTimeout(r, BATCH_INTERVAL_MS));
      const t = now();
      // Points sampled since the last batch, at 120 Hz.
      for (let at = lastPointAt + POINT_INTERVAL_MS; at <= t; at += POINT_INTERVAL_MS) {
        const progress = (at - strokeStart) / STROKE_MS;
        pending.push({
          x: 0.1 + 0.8 * progress,
          y: 0.1 + row * 0.8 + 0.03 * Math.sin(progress * 20),
          pressure: 0.3 + 0.4 * Math.abs(Math.sin(progress * 5)),
          timestamp: Math.round(at - startedAt),
        });
        lastPointAt = at;
      }
      if (pending.length === 0) continue;
      // The last point's time is when the batch is sent, so latency is purely
      // send -> teacher receive.
      const sentAt = Math.round(now() - startedAt);
      pending[pending.length - 1].timestamp = sentAt;
      const isComplete = now() - strokeStart >= STROKE_MS;
      const batch = {
        strokeId,
        points: pending,
        color: '#1f2937',
        lineWidth: 3,
        backgroundType: 'none',
        paperColor: 'white',
        isEraser: false,
        isComplete,
      };
      pending = [];
      try {
        await conn.send('SendStrokeBatch', batch);
        if (inWindow(sentAt)) sent++;
      } catch (err) {
        noteError(err);
      }
    }

    await new Promise(r => setTimeout(r, PAUSE_MS));
  }
}

main().catch(err => {
  parentPort.postMessage({ type: 'failed', roomIndex, error: String(err?.stack ?? err) });
});
