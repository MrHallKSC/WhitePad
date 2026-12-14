// Teacher tokens authorise the teacher role on the SignalR hub. They must
// never be in URLs or QR codes (otherwise any student could replay them).
// They are kept in this browser's localStorage, keyed by roomId, so a teacher
// who closes the dashboard tab can reopen the room from the start page
// ("Your rooms"). Rooms are forgotten after ROOM_KEEP_MS without the dashboard
// open (the server closes a room after 12 hours without activity anyway), when
// the teacher leaves the room, or when they forget it from the list.
// Before 0.27.0 they were kept in sessionStorage (one tab only): those are
// moved across when read, so a dashboard open during an update still refreshes.

const KEY_PREFIX = 'whitepad:teacherToken:';
const ROOM_KEY_PREFIX = 'whitepad:teacherRoom:';

/** How long a room stays on this browser's list after the dashboard was last open. */
export const ROOM_KEEP_MS = 12 * 60 * 60 * 1000;

function store(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return typeof window !== 'undefined' ? window[kind] ?? null : null;
  } catch {
    return null;
  }
}

const lasting = () => store('localStorage');

// Reads a key, moving it from sessionStorage (where 0.26.0 and earlier kept it).
function readKey(key: string): string | null {
  const local = lasting();
  const value = local?.getItem(key) ?? null;
  if (value !== null) return value;
  const tab = store('sessionStorage');
  const old = tab?.getItem(key) ?? null;
  if (old !== null && local) {
    try {
      local.setItem(key, old);
      tab?.removeItem(key);
    } catch {
      // Storage full or blocked: keep using the tab's copy.
    }
  }
  return old;
}

function removeKey(key: string): void {
  lasting()?.removeItem(key);
  store('sessionStorage')?.removeItem(key);
}

function writeKey(key: string, value: string): void {
  try {
    lasting()?.setItem(key, value);
  } catch {
    // Storage full or blocked (private browsing): fall back to this tab only.
    store('sessionStorage')?.setItem(key, value);
  }
}

export function storeTeacherToken(roomId: string, token: string): void {
  writeKey(KEY_PREFIX + roomId, token);
}

export function readTeacherToken(roomId: string): string | null {
  return readKey(KEY_PREFIX + roomId);
}

export function clearTeacherToken(roomId: string): void {
  removeKey(KEY_PREFIX + roomId);
}

// Non-secret room details the dashboard needs to reopen itself (the URL only
// carries the roomId). Same storage as the token, so a reopened dashboard can
// rejoin but a copied URL on another computer cannot.
export type StoredTeacherRoom = {
  roomName: string;
  joinToken: string;
  joinUrl: string;
  /** When the dashboard was last open (ms since 1970); missing on rooms saved before 0.27.0. */
  lastOpenedAt?: number;
};

export function storeTeacherRoom(roomId: string, room: StoredTeacherRoom, now = Date.now()): void {
  writeKey(ROOM_KEY_PREFIX + roomId, JSON.stringify({ ...room, lastOpenedAt: room.lastOpenedAt ?? now }));
}

function parseRoom(raw: string | null): StoredTeacherRoom | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredTeacherRoom>;
    if (typeof parsed.roomName !== 'string' || typeof parsed.joinToken !== 'string' || typeof parsed.joinUrl !== 'string') {
      return null;
    }
    const room: StoredTeacherRoom = { roomName: parsed.roomName, joinToken: parsed.joinToken, joinUrl: parsed.joinUrl };
    if (typeof parsed.lastOpenedAt === 'number' && Number.isFinite(parsed.lastOpenedAt)) {
      room.lastOpenedAt = parsed.lastOpenedAt;
    }
    return room;
  } catch {
    return null;
  }
}

export function readTeacherRoom(roomId: string): StoredTeacherRoom | null {
  return parseRoom(readKey(ROOM_KEY_PREFIX + roomId));
}

export function clearTeacherRoom(roomId: string): void {
  removeKey(ROOM_KEY_PREFIX + roomId);
}

/** Records that the dashboard for this room is (or was just) open, keeping it on the list. */
export function touchTeacherRoom(roomId: string, now = Date.now()): void {
  const room = readTeacherRoom(roomId);
  if (room) storeTeacherRoom(roomId, { ...room, lastOpenedAt: now }, now);
}

/** Takes a room off this browser: its token and details. */
export function forgetTeacherRoom(roomId: string): void {
  clearTeacherToken(roomId);
  clearTeacherRoom(roomId);
}

export type ReopenableRoom = StoredTeacherRoom & { roomId: string; lastOpenedAt: number };

/**
 * Rooms this browser can reopen, most recently open first. Rooms not open for
 * ROOM_KEEP_MS, and half-saved ones, are forgotten on the way.
 */
export function listTeacherRooms(now = Date.now()): ReopenableRoom[] {
  const local = lasting();
  if (!local) return [];
  const roomIds = new Set<string>();
  for (let i = 0; i < local.length; i++) {
    const key = local.key(i);
    if (key?.startsWith(ROOM_KEY_PREFIX)) roomIds.add(key.slice(ROOM_KEY_PREFIX.length));
    else if (key?.startsWith(KEY_PREFIX)) roomIds.add(key.slice(KEY_PREFIX.length));
  }

  const rooms: ReopenableRoom[] = [];
  for (const roomId of roomIds) {
    const room = parseRoom(local.getItem(ROOM_KEY_PREFIX + roomId));
    const token = local.getItem(KEY_PREFIX + roomId);
    const lastOpenedAt = room?.lastOpenedAt;
    if (!room || !token || lastOpenedAt === undefined || now - lastOpenedAt > ROOM_KEEP_MS) {
      forgetTeacherRoom(roomId);
      continue;
    }
    rooms.push({ ...room, roomId, lastOpenedAt });
  }
  return rooms.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
}
