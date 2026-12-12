/** What GET /api/status returns (see WhitePad.Server/Monitoring/ServerStatus.cs). */
export interface ServerStatus {
  version: string;
  commit: string | null;
  startedAt: string;
  uptimeSeconds: number;
  rooms: number;
  teachersOnline: number;
  studentsOnline: number;
  studentsOffline: number;
  connections: number;
  messagesPerSecond: number;
  drawingMessagesPerSecond: number;
  totalMessages: number;
  memoryMegabytes: number;
}

/** "3d 4h", "2h 05m", "4m 09s", "12s" */
export function formatUptime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${pad(minutes)}m`;
  if (minutes > 0) return `${minutes}m ${pad(seconds)}s`;
  return `${seconds}s`;
}

export async function fetchServerStatus(signal?: AbortSignal): Promise<ServerStatus> {
  const response = await fetch('/api/status', { signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`Server answered ${response.status}`);
  return (await response.json()) as ServerStatus;
}
