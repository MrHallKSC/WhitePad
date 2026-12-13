/**
 * The staff code some servers need before a room can be created
 * (Room:StaffCode on the server). The teacher can have this browser remember it.
 */

const STORAGE_KEY = 'whitepad.staffCode.optIn';

export function readRememberedStaffCode(storage: Storage = window.localStorage): string {
  try {
    storage.removeItem('whitepad.staffCode'); // Earlier releases remembered codes by default.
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
