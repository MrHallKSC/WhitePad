/**
 * The staff code some servers need before a room can be created
 * (Room:StaffCode on the server). The teacher can have this browser remember it.
 */

const STORAGE_KEY = 'whitepad.staffCode';

export async function fetchStaffCodeRequired(): Promise<boolean> {
  try {
    const response = await fetch('/api/room-settings', { cache: 'no-store' });
    if (!response.ok) return false;
    const settings = (await response.json()) as { staffCodeRequired?: boolean };
    return settings.staffCodeRequired === true;
  } catch {
    // Unknown: don't block the form. The server still checks.
    return false;
  }
}

export function readRememberedStaffCode(storage: Storage = window.localStorage): string {
  try {
    return storage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function rememberStaffCode(code: string | null, storage: Storage = window.localStorage): void {
  try {
    if (code) storage.setItem(STORAGE_KEY, code);
    else storage.removeItem(STORAGE_KEY);
  } catch {
    // Storage unavailable: the teacher types it each time.
  }
}

/**
 * The server's message from a refused hub call, without SignalR's wrapper
 * ("An unexpected error occurred invoking 'X' on the server. HubException: ...").
 */
export function hubErrorMessage(error: unknown): string | null {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const marker = 'HubException: ';
  const at = text.indexOf(marker);
  return at >= 0 ? text.slice(at + marker.length).trim() || null : null;
}
