import { useEffect, useState } from 'react';
import { formatVersion } from '../shared/version';
import { fetchServerStatus, formatUptime, type ServerStatus } from './serverStatus';

const REFRESH_MS = 5000;

/**
 * /status: is the server up, and how busy is it? Totals only (no rooms or
 * names), refreshed every few seconds. Linked from the teacher version label.
 */
function StatusPage() {
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);

  useEffect(() => {
    let controller: AbortController | null = null;
    let cancelled = false;

    const load = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const next = await fetchServerStatus(controller.signal);
        if (cancelled) return;
        setStatus(next);
        setError(null);
      } catch (e) {
        if (cancelled || (e instanceof DOMException && e.name === 'AbortError')) return;
        setError(e instanceof Error ? e.message : 'Could not reach the server');
      }
      if (!cancelled) setCheckedAt(new Date());
    };

    void load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      controller?.abort();
    };
  }, []);

  const healthy = status !== null && error === null;

  return (
    <main className="status-page">
      <h1>WhitePad server status</h1>
      <p className={`status-banner ${healthy ? 'is-ok' : 'is-down'}`} role="status">
        {status === null && error === null
          ? 'Checking…'
          : healthy
            ? 'Server is running'
            : `Server not reachable: ${error}`}
      </p>

      {status && (
        <dl className="status-grid">
          <Stat label="Server version" value={`v${status.version}${status.commit ? ` · ${status.commit}` : ''}`} />
          <Stat label="Running for" value={formatUptime(status.uptimeSeconds)} />
          <Stat label="Rooms open" value={status.rooms} />
          <Stat label="Teachers connected" value={status.teachersOnline} />
          <Stat label="Students connected" value={status.studentsOnline} />
          <Stat label="Students reconnecting" value={status.studentsOffline} />
          <Stat label="Connections" value={status.connections} />
          <Stat label="Messages per second" value={status.messagesPerSecond} />
          <Stat label="Drawing updates per second" value={status.drawingMessagesPerSecond} />
          <Stat label="Memory" value={`${status.memoryMegabytes} MB`} />
        </dl>
      )}

      <p className="status-footnote">
        This page: {formatVersion()}
        {checkedAt && <> · checked {checkedAt.toLocaleTimeString()}</>} · refreshes every{' '}
        {REFRESH_MS / 1000}s · <a href="/check">Connection check</a> ·{' '}
        <a href="/teacher">Teacher dashboard</a>
      </p>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="status-stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export default StatusPage;
