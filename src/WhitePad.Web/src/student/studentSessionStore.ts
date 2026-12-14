import { canSaveSession } from '../shared/sessionStorage';

export type StoredStudentSession = {
  roomId: string;
  joinToken: string;
  studentSessionToken: string;
  savedAt: number;
};

const STUDENT_SESSION_PREFIX = 'whitepad.studentSession.';
/** Rooms expire after 12 hours of inactivity; prune saved session tokens at the same horizon. */
export const MAX_SESSION_AGE_MS = 12 * 60 * 60 * 1000;

const storageKey = (roomId: string) => `${STUDENT_SESSION_PREFIX}${roomId}`;

/** Sweeps expired or unreadable student session tokens from localStorage. */
export function pruneOldSessions(now = Date.now(), storage?: Storage) {
  try {
    const store = storage ?? window.localStorage;
    const staleKeys: string[] = [];
    const upgraded: Array<[string, StoredStudentSession]> = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key || !key.startsWith(STUDENT_SESSION_PREFIX)) continue;
      try {
        const raw = store.getItem(key);
        const parsed = raw ? (JSON.parse(raw) as Partial<StoredStudentSession>) : null;
        if (!parsed || typeof parsed.roomId !== 'string' || !parsed.studentSessionToken) {
          staleKeys.push(key);
        } else if (typeof parsed.savedAt !== 'number') {
          // Legacy session saved before TTL existed: preserve across upgrade and start its 12h clock now.
          upgraded.push([key, {
            roomId: parsed.roomId,
            joinToken: typeof parsed.joinToken === 'string' ? parsed.joinToken : '',
            studentSessionToken: parsed.studentSessionToken,
            savedAt: now,
          }]);
        } else if (now - parsed.savedAt > MAX_SESSION_AGE_MS) {
          staleKeys.push(key);
        }
      } catch {
        staleKeys.push(key);
      }
    }
    for (const [key, entry] of upgraded) store.setItem(key, JSON.stringify(entry));
    for (const key of staleKeys) store.removeItem(key);
  } catch {
    // Ignore restricted storage environments (including Safari throwing on window.localStorage).
  }
}

// Keys include the socket's account scope and room, independent of join code rotation.
export function readStoredSession(roomId: string, now = Date.now(), storage?: Storage): StoredStudentSession | null {
  try {
    const store = storage ?? window.localStorage;
    pruneOldSessions(now, store);
    const raw = store.getItem(storageKey(roomId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredStudentSession>;
    if (
      parsed.roomId !== roomId
      || !parsed.studentSessionToken
      || typeof parsed.savedAt !== 'number'
      || now - parsed.savedAt > MAX_SESSION_AGE_MS
    ) {
      store.removeItem(storageKey(roomId));
      return null;
    }
    return parsed as StoredStudentSession;
  } catch {
    return null;
  }
}

export function writeStoredSession(
  roomId: string,
  joinToken: string,
  studentSessionToken: string,
  now = Date.now(),
  storage?: Storage,
) {
  try {
    if (!canSaveSession()) return;
    const store = storage ?? window.localStorage;
    pruneOldSessions(now, store);
    store.setItem(storageKey(roomId), JSON.stringify({
      roomId,
      joinToken,
      studentSessionToken,
      savedAt: now,
    } satisfies StoredStudentSession));
  } catch {
    // Storage can be unavailable in private/restricted browser modes.
  }
}

export function clearStoredSession(roomId: string, storage?: Storage) {
  try {
    const store = storage ?? window.localStorage;
    store.removeItem(storageKey(roomId));
  } catch {
    // Ignore storage failures.
  }
}
