import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearTeacherRoom,
  clearTeacherToken,
  forgetTeacherRoom,
  listTeacherRooms,
  readTeacherRoom,
  readTeacherToken,
  ROOM_KEEP_MS,
  storeTeacherRoom,
  storeTeacherToken,
  touchTeacherRoom,
} from '../teacherTokenStore';

// A minimal in-memory Storage implementation for the round-trip tests.
function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => map.delete(key),
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('teacherTokenStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('with storage available', () => {
    beforeEach(() => {
      vi.stubGlobal('window', { localStorage: createMemoryStorage(), sessionStorage: createMemoryStorage() });
    });

    it('stores and reads a token back', () => {
      storeTeacherToken('room-1', 'secret-token');
      expect(readTeacherToken('room-1')).toBe('secret-token');
    });

    it('returns null for an unknown room', () => {
      expect(readTeacherToken('never-stored')).toBeNull();
    });

    it('clears a stored token', () => {
      storeTeacherToken('room-1', 'secret-token');
      clearTeacherToken('room-1');
      expect(readTeacherToken('room-1')).toBeNull();
    });

    it('keeps tokens namespaced per room', () => {
      storeTeacherToken('room-1', 'token-1');
      storeTeacherToken('room-2', 'token-2');

      expect(readTeacherToken('room-1')).toBe('token-1');
      expect(readTeacherToken('room-2')).toBe('token-2');

      clearTeacherToken('room-1');
      expect(readTeacherToken('room-1')).toBeNull();
      expect(readTeacherToken('room-2')).toBe('token-2');
    });

    it('stores and reads room details back for a dashboard refresh', () => {
      const room = { roomName: 'Maths', joinToken: 'ABCD2345', joinUrl: 'https://x/join?roomId=room-1&token=ABCD2345' };
      storeTeacherRoom('room-1', room, 1000);
      expect(readTeacherRoom('room-1')).toEqual({ ...room, lastOpenedAt: 1000 });
      expect(readTeacherRoom('room-2')).toBeNull();

      clearTeacherRoom('room-1');
      expect(readTeacherRoom('room-1')).toBeNull();
    });

    it('ignores corrupt stored room details', () => {
      window.localStorage.setItem('whitepad:teacherRoom:room-1', '{not json');
      expect(readTeacherRoom('room-1')).toBeNull();

      window.localStorage.setItem('whitepad:teacherRoom:room-1', JSON.stringify({ roomName: 'Maths' }));
      expect(readTeacherRoom('room-1')).toBeNull();
    });

    it('keeps the room in lasting storage, so a closed tab can reopen it', () => {
      storeTeacherToken('room-1', 'secret-token');
      storeTeacherRoom('room-1', { roomName: 'Maths', joinToken: 'J', joinUrl: 'u' });
      expect(window.localStorage.getItem('whitepad:teacherToken:room-1')).toBe('secret-token');
      expect(window.sessionStorage.length).toBe(0);
    });

    it('moves a room kept by 0.26.0 or earlier (this tab only) into lasting storage', () => {
      window.sessionStorage.setItem('whitepad:teacherToken:room-1', 'old-token');
      window.sessionStorage.setItem('whitepad:teacherRoom:room-1', JSON.stringify({ roomName: 'Maths', joinToken: 'J', joinUrl: 'u' }));

      expect(readTeacherToken('room-1')).toBe('old-token');
      expect(readTeacherRoom('room-1')).toEqual({ roomName: 'Maths', joinToken: 'J', joinUrl: 'u' });
      expect(window.localStorage.getItem('whitepad:teacherToken:room-1')).toBe('old-token');
      expect(window.sessionStorage.length).toBe(0);
    });

    it('lists rooms to reopen, most recently open first', () => {
      storeTeacherToken('room-1', 't1');
      storeTeacherRoom('room-1', { roomName: 'Maths', joinToken: 'J1', joinUrl: 'u1' }, 1000);
      storeTeacherToken('room-2', 't2');
      storeTeacherRoom('room-2', { roomName: 'Physics', joinToken: 'J2', joinUrl: 'u2' }, 2000);

      expect(listTeacherRooms(3000).map(r => r.roomName)).toEqual(['Physics', 'Maths']);

      touchTeacherRoom('room-1', 4000);
      const rooms = listTeacherRooms(5000);
      expect(rooms.map(r => r.roomId)).toEqual(['room-1', 'room-2']);
      expect(rooms[0]).toEqual({ roomId: 'room-1', roomName: 'Maths', joinToken: 'J1', joinUrl: 'u1', lastOpenedAt: 4000 });
      expect(rooms[0]).not.toHaveProperty('teacherToken');
    });

    it('forgets rooms not open for twelve hours, and half-saved ones', () => {
      storeTeacherToken('old', 't-old');
      storeTeacherRoom('old', { roomName: 'Old', joinToken: 'J', joinUrl: 'u' }, 0);
      storeTeacherToken('recent', 't-recent');
      storeTeacherRoom('recent', { roomName: 'Recent', joinToken: 'J', joinUrl: 'u' }, 2 * ROOM_KEEP_MS - 1000);
      storeTeacherToken('no-details', 't');
      storeTeacherRoom('no-token', { roomName: 'No token', joinToken: 'J', joinUrl: 'u' }, ROOM_KEEP_MS);

      expect(listTeacherRooms(ROOM_KEEP_MS + 1).map(r => r.roomId)).toEqual(['recent']);
      expect(readTeacherToken('old')).toBeNull();
      expect(readTeacherToken('no-details')).toBeNull();
      expect(readTeacherRoom('no-token')).toBeNull();
      expect(readTeacherToken('recent')).toBe('t-recent');
    });

    it('forgets a room (token and details) when the teacher leaves it', () => {
      storeTeacherToken('room-1', 't1');
      storeTeacherRoom('room-1', { roomName: 'Maths', joinToken: 'J', joinUrl: 'u' });
      forgetTeacherRoom('room-1');
      expect(readTeacherToken('room-1')).toBeNull();
      expect(readTeacherRoom('room-1')).toBeNull();
      expect(listTeacherRooms()).toEqual([]);
    });
  });

  describe('when window/storage is unavailable (SSR safety)', () => {
    beforeEach(() => {
      vi.stubGlobal('window', undefined);
    });

    it('read returns null without throwing', () => {
      expect(readTeacherToken('room-1')).toBeNull();
    });

    it('store and clear are no-ops without throwing', () => {
      expect(() => storeTeacherToken('room-1', 'token')).not.toThrow();
      expect(() => clearTeacherToken('room-1')).not.toThrow();
      expect(listTeacherRooms()).toEqual([]);
    });
  });
});
