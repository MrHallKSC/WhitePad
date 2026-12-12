/**
 * The checks behind the /check page: can this device reach the server, do
 * WebSockets get through (school web filters sometimes block them), and how
 * long does a round trip take over the live connection?
 *
 * The browser-facing parts are passed in (ConnectionCheckDeps) so the order,
 * verdicts and advice can be tested without a server.
 */

export type CheckState = 'waiting' | 'running' | 'pass' | 'warn' | 'fail';

export type CheckId = 'server' | 'websocket' | 'latency';

export interface CheckResult {
  id: CheckId;
  title: string;
  state: CheckState;
  detail: string;
  /** What to do about a warning or failure, in plain words. */
  advice?: string;
}

/** A live connection the latency check can ping. */
export interface PingableConnection {
  /** Resolves when the server answers one ping. */
  ping(): Promise<void>;
  stop(): Promise<void>;
}

export interface ConnectionCheckDeps {
  /** GET /health; resolves with the server version. */
  fetchHealth(): Promise<{ version: string }>;
  /** Connect using WebSockets only. */
  connectWebSocket(): Promise<PingableConnection>;
  /** Connect with whatever transport works (falls back to long polling). */
  connectAnyTransport(): Promise<PingableConnection>;
  now(): number;
}

export const PING_COUNT = 10;

/** Round trips at or under this feel instant when drawing. */
export const GOOD_LATENCY_MS = 150;
/** Above this, ink visibly lags on the teacher's screen. */
export const SLOW_LATENCY_MS = 400;

export const CHECK_TITLES: Record<CheckId, string> = {
  server: 'Server reachable',
  websocket: 'Live connection (WebSockets)',
  latency: 'Round-trip time',
};

export function initialResults(): CheckResult[] {
  return (Object.keys(CHECK_TITLES) as CheckId[]).map((id) => ({
    id,
    title: CHECK_TITLES[id],
    state: 'waiting',
    detail: 'Waiting…',
  }));
}

export interface LatencySummary {
  best: number;
  median: number;
  worst: number;
}

export function summarizeLatency(samples: number[]): LatencySummary {
  if (samples.length === 0) throw new Error('No samples');
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return {
    best: Math.round(sorted[0]),
    median: Math.round(median),
    worst: Math.round(sorted[sorted.length - 1]),
  };
}

export function latencyResult(summary: LatencySummary): Omit<CheckResult, 'id' | 'title'> {
  const detail = `Typical ${summary.median} ms (best ${summary.best} ms, worst ${summary.worst} ms)`;
  if (summary.median <= GOOD_LATENCY_MS) return { state: 'pass', detail };
  if (summary.median <= SLOW_LATENCY_MS) {
    return {
      state: 'warn',
      detail,
      advice: 'Usable, but drawing may appear on the teacher screen with a slight delay. A busy or weak Wi-Fi signal is the usual cause.',
    };
  }
  return {
    state: 'fail',
    detail,
    advice: 'Too slow for live drawing. Try moving closer to the Wi-Fi access point, or ask IT to check the network.',
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs the checks in order, reporting each change through onUpdate (which
 * receives the whole list). Later checks are skipped if the server can't be
 * reached at all.
 */
export async function runConnectionChecks(
  deps: ConnectionCheckDeps,
  onUpdate: (results: CheckResult[]) => void,
): Promise<CheckResult[]> {
  let results = initialResults();
  const set = (id: CheckId, change: Omit<CheckResult, 'id' | 'title'>) => {
    results = results.map((r) => (r.id === id ? { id, title: r.title, ...change } : r));
    onUpdate(results);
  };

  // 1. Plain HTTPS request.
  set('server', { state: 'running', detail: 'Contacting the server…' });
  try {
    const started = deps.now();
    const health = await deps.fetchHealth();
    set('server', {
      state: 'pass',
      detail: `Answered in ${Math.round(deps.now() - started)} ms (server v${health.version})`,
    });
  } catch (error) {
    set('server', {
      state: 'fail',
      detail: `No answer: ${errorText(error)}`,
      advice:
        'Check the device is on Wi-Fi and can open other websites. If it can, the school web filter or firewall may be blocking this site: ask IT to allow it.',
    });
    const skipped = { state: 'fail' as const, detail: 'Skipped: the server could not be reached.' };
    set('websocket', skipped);
    set('latency', skipped);
    return results;
  }

  // 2. WebSockets, which live drawing depends on.
  set('websocket', { state: 'running', detail: 'Opening a live connection…' });
  let connection: PingableConnection | null = null;
  try {
    connection = await deps.connectWebSocket();
    set('websocket', { state: 'pass', detail: 'WebSockets work.' });
  } catch (wsError) {
    try {
      connection = await deps.connectAnyTransport();
      set('websocket', {
        state: 'warn',
        // The library's error text is long and technical; it adds nothing here.
        detail: wsError instanceof Error && wsError.message.includes('timed out')
          ? 'WebSockets timed out; connected using a slower fallback.'
          : 'WebSockets are blocked; connected using a slower fallback.',
        advice:
          'WhitePad will work, but drawing will lag and use more data. Ask IT to allow WebSocket connections to this site through the web filter or proxy.',
      });
    } catch (anyError) {
      set('websocket', {
        state: 'fail',
        detail: `Could not open a live connection: ${errorText(anyError)}`,
        advice: 'Ask IT to allow WebSocket connections to this site through the web filter or proxy.',
      });
      set('latency', { state: 'fail', detail: 'Skipped: no live connection.' });
      return results;
    }
  }

  // 3. Round trips over that connection, the same path drawing takes.
  set('latency', { state: 'running', detail: `Measuring (${PING_COUNT} round trips)…` });
  try {
    const samples: number[] = [];
    for (let i = 0; i < PING_COUNT; i++) {
      const started = deps.now();
      await connection.ping();
      samples.push(deps.now() - started);
    }
    set('latency', latencyResult(summarizeLatency(samples)));
  } catch (error) {
    set('latency', {
      state: 'fail',
      detail: `The connection dropped while measuring: ${errorText(error)}`,
      advice: 'The Wi-Fi connection may be unstable. Run the check again; if it keeps failing, ask IT to check the network.',
    });
  } finally {
    await connection.stop().catch(() => undefined);
  }

  return results;
}

/** Plain-text report for the "Copy results" button (to paste into an email to IT). */
export function formatReport(results: CheckResult[], deviceLines: string[], when: Date, pageUrl: string): string {
  const mark: Record<CheckState, string> = { waiting: '…', running: '…', pass: 'OK', warn: 'WARNING', fail: 'FAILED' };
  const lines = [`WhitePad connection check, ${when.toLocaleString()}`, `Page: ${pageUrl}`, ''];
  for (const r of results) {
    lines.push(`[${mark[r.state]}] ${r.title}: ${r.detail}`);
    if (r.advice) lines.push(`    ${r.advice}`);
  }
  lines.push('', 'Device:', ...deviceLines.map((l) => `  ${l}`));
  return lines.join('\n');
}
