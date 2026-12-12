// Teacher tokens authorise the teacher role on the SignalR hub. They must
// never be in URLs or QR codes (otherwise any student could replay them),
// so we hold them in sessionStorage keyed by roomId for the lifetime of the
// tab. Closing the tab forgets the token, which matches the create-room flow:
// re-entering the dashboard requires creating a fresh room anyway.

const KEY_PREFIX = 'whitepad:teacherToken:';

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function storeTeacherToken(roomId: string, token: string): void {
  storage()?.setItem(KEY_PREFIX + roomId, token);
}

export function readTeacherToken(roomId: string): string | null {
  return storage()?.getItem(KEY_PREFIX + roomId) ?? null;
}

export function clearTeacherToken(roomId: string): void {
  storage()?.removeItem(KEY_PREFIX + roomId);
}

// Non-secret room details the dashboard needs to re-open itself after a page
// refresh (the URL only carries the roomId). Same tab-scoped storage as the
// token, so a refreshed dashboard can rejoin but a copied URL cannot.
export type StoredTeacherRoom = {
  roomName: string;
  joinToken: string;
  joinUrl: string;
};

const ROOM_KEY_PREFIX = 'whitepad:teacherRoom:';

export function storeTeacherRoom(roomId: string, room: StoredTeacherRoom): void {
  storage()?.setItem(ROOM_KEY_PREFIX + roomId, JSON.stringify(room));
}

export function readTeacherRoom(roomId: string): StoredTeacherRoom | null {
  const raw = storage()?.getItem(ROOM_KEY_PREFIX + roomId);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredTeacherRoom>;
    if (typeof parsed.roomName !== 'string' || typeof parsed.joinToken !== 'string' || typeof parsed.joinUrl !== 'string') {
      return null;
    }
    return { roomName: parsed.roomName, joinToken: parsed.joinToken, joinUrl: parsed.joinUrl };
  } catch {
    return null;
  }
}

export function clearTeacherRoom(roomId: string): void {
  storage()?.removeItem(ROOM_KEY_PREFIX + roomId);
}
