import { describe, expect, it } from 'vitest';
import {
  clearStoredSession,
  MAX_SESSION_AGE_MS,
  pruneOldSessions,
  readStoredSession,
  writeStoredSession,
} from '../studentSessionStore';

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear() { data.clear(); },
    getItem(key: string) { return data.get(key) ?? null; },
    key(index: number) { return Array.from(data.keys())[index] ?? null; },
    removeItem(key: string) { data.delete(key); },
    setItem(key: string, value: string) { data.set(key, value); },
  };
}

describe('studentSessionStore', () => {
  it('stores and reads sessions with a timestamp within the 12-hour TTL', () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    writeStoredSession('anon:room-1', 'JOIN1', 'TOK1', t0, storage);
    const loaded = readStoredSession('anon:room-1', t0 + MAX_SESSION_AGE_MS - 1000, storage);

    expect(loaded).toEqual({
      roomId: 'anon:room-1',
      joinToken: 'JOIN1',
      studentSessionToken: 'TOK1',
      savedAt: t0,
    });
  });

  it('prunes expired sessions, upgrades legacy untimestamped sessions, and leaves unrelated keys alone', () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;

    storage.setItem('unrelated.key', 'keep');
    writeStoredSession('anon:expired', 'J1', 'T1', t0, storage);
    writeStoredSession('anon:fresh', 'J2', 'T2', t0 + MAX_SESSION_AGE_MS, storage);
    storage.setItem('whitepad.studentSession.anon:legacy', JSON.stringify({
      roomId: 'anon:legacy', joinToken: 'J', studentSessionToken: 'OLD',
    }));
    storage.setItem('whitepad.studentSession.anon:corrupt', 'not-json');

    const now = t0 + MAX_SESSION_AGE_MS + 1;
    pruneOldSessions(now, storage);

    expect(storage.getItem('unrelated.key')).toBe('keep');
    expect(storage.getItem('whitepad.studentSession.anon:corrupt')).toBeNull();
    expect(storage.getItem('whitepad.studentSession.anon:expired')).toBeNull();
    // Legacy session without savedAt is preserved across upgrade and stamped with now.
    expect(readStoredSession('anon:legacy', now, storage)).toEqual({
      roomId: 'anon:legacy',
      joinToken: 'J',
      studentSessionToken: 'OLD',
      savedAt: now,
    });
    expect(readStoredSession('anon:fresh', now, storage)?.studentSessionToken).toBe('T2');

    clearStoredSession('anon:fresh', storage);
    expect(readStoredSession('anon:fresh', now, storage)).toBeNull();

    // Legacy session expires once MAX_SESSION_AGE_MS has elapsed after upgrade.
    expect(readStoredSession('anon:legacy', now + MAX_SESSION_AGE_MS + 1, storage)).toBeNull();
  });

  it('does not throw when window.localStorage access throws SecurityError', () => {
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        get localStorage() {
          throw new Error('SecurityError: storage blocked');
        },
      },
    });
    try {
      expect(() => pruneOldSessions()).not.toThrow();
      expect(readStoredSession('anon:room-1')).toBeNull();
      expect(() => writeStoredSession('anon:room-1', 'J', 'T')).not.toThrow();
      expect(() => clearStoredSession('anon:room-1')).not.toThrow();
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: originalWindow,
      });
    }
  });
});
