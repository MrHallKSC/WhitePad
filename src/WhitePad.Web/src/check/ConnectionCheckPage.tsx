import { useCallback, useEffect, useRef, useState } from 'react';
import * as signalR from '@microsoft/signalr';
import { HubMethods } from '../shared/constants/hubContract';
import { formatVersion } from '../shared/version';
import {
  formatReport,
  initialResults,
  runConnectionChecks,
  type CheckResult,
  type CheckState,
  type ConnectionCheckDeps,
  type PingableConnection,
} from './connectionChecks';

const HUB_URL = '/hub/whiteboard';
const TIMEOUT_MS = 10000;

function withTimeout<T>(promise: Promise<T>, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`${what} timed out after ${TIMEOUT_MS / 1000}s`)), TIMEOUT_MS);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function connect(options: signalR.IHttpConnectionOptions): Promise<PingableConnection> {
  const connection = new signalR.HubConnectionBuilder()
    .withUrl(HUB_URL, options)
    .configureLogging(signalR.LogLevel.None)
    .build();
  try {
    await withTimeout(connection.start(), 'Connecting');
  } catch (error) {
    void connection.stop();
    throw error;
  }
  return {
    ping: () => withTimeout(connection.invoke(HubMethods.Ping), 'Ping').then(() => undefined),
    stop: () => connection.stop(),
  };
}

const browserDeps: ConnectionCheckDeps = {
  fetchHealth: async () => {
    const response = await withTimeout(fetch('/health', { cache: 'no-store' }), 'Request');
    if (!response.ok) throw new Error(`server answered ${response.status}`);
    return (await response.json()) as { version: string };
  },
  connectWebSocket: () => connect({ transport: signalR.HttpTransportType.WebSockets, skipNegotiation: true }),
  connectAnyTransport: () => connect({}),
  now: () => performance.now(),
};

function deviceLines(): string[] {
  const dpr = window.devicePixelRatio || 1;
  return [
    `Browser: ${navigator.userAgent}`,
    `Screen: ${window.screen.width} × ${window.screen.height} at ${dpr}× (window ${window.innerWidth} × ${window.innerHeight})`,
    `Touch points: ${navigator.maxTouchPoints ?? 0}`,
    `Secure page (HTTPS): ${window.isSecureContext ? 'yes' : 'no'}`,
    `Browser says online: ${navigator.onLine ? 'yes' : 'no'}`,
    `WhitePad: ${formatVersion()}`,
  ];
}

// Drawn rather than text glyphs, which some fonts lack.
const ICON_PATHS: Record<CheckState, string> = {
  waiting: 'M12 12h.01',
  running: 'M7 12h.01M12 12h.01M17 12h.01',
  pass: 'M6 12.5l4 4 8-9',
  warn: 'M12 7v6M12 17h.01',
  fail: 'M8 8l8 8M16 8l-8 8',
};

function StateIcon({ state }: { state: CheckState }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d={ICON_PATHS[state]} />
    </svg>
  );
}
const STATE_LABELS: Record<CheckState, string> = {
  waiting: 'waiting',
  running: 'checking',
  pass: 'passed',
  warn: 'warning',
  fail: 'failed',
};

/**
 * /check: a page a student, teacher or IT technician can open on any device to
 * see whether WhitePad will work on this network, with advice and a report
 * to copy for IT.
 */
function ConnectionCheckPage() {
  const [results, setResults] = useState<CheckResult[]>(initialResults);
  const [running, setRunning] = useState(false);
  const [finishedAt, setFinishedAt] = useState<Date | null>(null);
  const [copied, setCopied] = useState(false);
  const runningRef = useRef(false);

  const run = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    setCopied(false);
    setFinishedAt(null);
    setResults(initialResults());
    try {
      await runConnectionChecks(browserDeps, setResults);
    } finally {
      runningRef.current = false;
      setRunning(false);
      setFinishedAt(new Date());
    }
  }, []);

  useEffect(() => {
    void run();
  }, [run]);

  const copyReport = async () => {
    const report = formatReport(results, deviceLines(), finishedAt ?? new Date(), window.location.origin);
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
    } catch {
      window.prompt('Copy these results:', report);
    }
  };

  const overall: CheckState | null = finishedAt
    ? results.some((r) => r.state === 'fail')
      ? 'fail'
      : results.some((r) => r.state === 'warn')
        ? 'warn'
        : 'pass'
    : null;

  return (
    <main className="check-page">
      <h1>Connection check</h1>
      <p className="check-intro">Checks whether WhitePad will work on this device and network.</p>

      {overall && (
        <p className={`check-overall is-${overall}`} role="status">
          {overall === 'pass' && 'All good: WhitePad should work well here.'}
          {overall === 'warn' && 'WhitePad will work, with the problems below.'}
          {overall === 'fail' && 'WhitePad will not work properly here. See below.'}
        </p>
      )}

      <ol className="check-list" aria-live="polite">
        {results.map((r) => (
          <li key={r.id} className={`check-item is-${r.state}`}>
            <span className="check-icon" aria-hidden="true">
              <StateIcon state={r.state} />
            </span>
            <div>
              <h2>
                {r.title} <span className="visually-hidden">({STATE_LABELS[r.state]})</span>
              </h2>
              <p className="check-detail">{r.detail}</p>
              {r.advice && <p className="check-advice">{r.advice}</p>}
            </div>
          </li>
        ))}
      </ol>

      <div className="check-actions">
        <button type="button" className="button primary" onClick={() => void run()} disabled={running}>
          {running ? 'Checking…' : 'Check again'}
        </button>
        <button type="button" className="button secondary" onClick={() => void copyReport()} disabled={running}>
          {copied ? 'Copied' : 'Copy results for IT'}
        </button>
      </div>

      <details className="check-device">
        <summary>About this device</summary>
        <ul>
          {deviceLines().map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
    </main>
  );
}

export default ConnectionCheckPage;
