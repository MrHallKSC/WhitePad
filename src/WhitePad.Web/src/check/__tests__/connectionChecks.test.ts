import { describe, expect, it } from 'vitest';
import {
  PING_COUNT,
  formatReport,
  latencyResult,
  runConnectionChecks,
  summarizeLatency,
  type CheckResult,
  type ConnectionCheckDeps,
  type PingableConnection,
} from '../connectionChecks';

/** A fake clock that each ping advances by pingMs. */
function fakeDeps(overrides: Partial<ConnectionCheckDeps> & { pingMs?: number } = {}) {
  let clock = 0;
  const stopped: string[] = [];
  const makeConnection = (name: string): PingableConnection => ({
    ping: async () => {
      clock += overrides.pingMs ?? 20;
    },
    stop: async () => {
      stopped.push(name);
    },
  });
  const deps: ConnectionCheckDeps = {
    fetchHealth: async () => {
      clock += 35;
      return { version: '0.8.0' };
    },
    connectWebSocket: async () => makeConnection('websocket'),
    connectAnyTransport: async () => makeConnection('fallback'),
    now: () => clock,
    ...overrides,
  };
  return { deps, stopped };
}

const stateOf = (results: CheckResult[]) => Object.fromEntries(results.map((r) => [r.id, r.state]));

describe('runConnectionChecks', () => {
  it('passes everything on a good network and closes the connection', async () => {
    const { deps, stopped } = fakeDeps();
    const updates: CheckResult[][] = [];

    const results = await runConnectionChecks(deps, (r) => updates.push(r));

    expect(stateOf(results)).toEqual({ server: 'pass', websocket: 'pass', latency: 'pass' });
    expect(results[0].detail).toBe('Answered in 35 ms (server v0.8.0)');
    expect(results[2].detail).toBe('Typical 20 ms (best 20 ms, worst 20 ms)');
    expect(stopped).toEqual(['websocket']);
    // Each check is shown running before its result.
    expect(updates.some((u) => u[1].state === 'running')).toBe(true);
  });

  it('skips the rest when the server cannot be reached', async () => {
    const { deps } = fakeDeps({
      fetchHealth: async () => {
        throw new Error('Load failed');
      },
    });

    const results = await runConnectionChecks(deps, () => {});

    expect(stateOf(results)).toEqual({ server: 'fail', websocket: 'fail', latency: 'fail' });
    expect(results[0].detail).toContain('Load failed');
    expect(results[0].advice).toMatch(/web filter or firewall/);
    expect(results[1].detail).toMatch(/Skipped/);
  });

  it('warns when WebSockets are blocked but a fallback works, and measures over the fallback', async () => {
    const { deps, stopped } = fakeDeps({
      connectWebSocket: async () => {
        throw new Error('WebSocket failed to connect');
      },
    });

    const results = await runConnectionChecks(deps, () => {});

    expect(stateOf(results)).toEqual({ server: 'pass', websocket: 'warn', latency: 'pass' });
    expect(results[1].advice).toMatch(/allow WebSocket connections/);
    expect(stopped).toEqual(['fallback']);
  });

  it('fails when no live connection can be opened at all', async () => {
    const fail = async (): Promise<PingableConnection> => {
      throw new Error('blocked');
    };
    const { deps } = fakeDeps({ connectWebSocket: fail, connectAnyTransport: fail });

    const results = await runConnectionChecks(deps, () => {});

    expect(stateOf(results)).toEqual({ server: 'pass', websocket: 'fail', latency: 'fail' });
  });

  it('reports a slow network', async () => {
    const { deps } = fakeDeps({ pingMs: 600 });
    const results = await runConnectionChecks(deps, () => {});
    expect(results[2].state).toBe('fail');
    expect(results[2].advice).toMatch(/Too slow/);
  });

  it('reports a connection that drops mid-measurement and still closes it', async () => {
    let pings = 0;
    const stopped: string[] = [];
    const { deps } = fakeDeps({
      connectWebSocket: async () => ({
        ping: async () => {
          if (++pings === 3) throw new Error('connection closed');
        },
        stop: async () => {
          stopped.push('ws');
        },
      }),
    });

    const results = await runConnectionChecks(deps, () => {});

    expect(results[2].state).toBe('fail');
    expect(results[2].detail).toContain('connection closed');
    expect(stopped).toEqual(['ws']);
  });

  it(`pings ${PING_COUNT} times`, async () => {
    let pings = 0;
    const { deps } = fakeDeps({
      connectWebSocket: async () => ({ ping: async () => void pings++, stop: async () => {} }),
    });
    await runConnectionChecks(deps, () => {});
    expect(pings).toBe(PING_COUNT);
  });
});

describe('latency helpers', () => {
  it('summarises samples (median of an even count is the middle pair)', () => {
    expect(summarizeLatency([30, 10, 20])).toEqual({ best: 10, median: 20, worst: 30 });
    expect(summarizeLatency([10, 40, 20, 30])).toEqual({ best: 10, median: 25, worst: 40 });
  });

  it('grades by the typical (median) time', () => {
    expect(latencyResult({ best: 5, median: 150, worst: 900 }).state).toBe('pass');
    expect(latencyResult({ best: 5, median: 151, worst: 200 }).state).toBe('warn');
    expect(latencyResult({ best: 5, median: 401, worst: 500 }).state).toBe('fail');
  });
});

describe('formatReport', () => {
  it('lists each check with its advice and the device details', () => {
    const report = formatReport(
      [
        { id: 'server', title: 'Server reachable', state: 'pass', detail: 'Answered in 30 ms' },
        { id: 'websocket', title: 'Live connection (WebSockets)', state: 'warn', detail: 'Blocked', advice: 'Ask IT.' },
        { id: 'latency', title: 'Round-trip time', state: 'fail', detail: 'Skipped' },
      ],
      ['Browser: Safari'],
      new Date(2026, 11, 12, 9, 30),
      'https://whiteboard.example',
    );

    expect(report).toContain('Page: https://whiteboard.example');
    expect(report).toContain('[OK] Server reachable: Answered in 30 ms');
    expect(report).toContain('[WARNING] Live connection (WebSockets): Blocked\n    Ask IT.');
    expect(report).toContain('[FAILED] Round-trip time: Skipped');
    expect(report).toContain('Device:\n  Browser: Safari');
  });
});
