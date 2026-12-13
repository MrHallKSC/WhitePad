import { describe, expect, it } from 'vitest';
import { hubErrorMessage, readRememberedStaffCode, rememberStaffCode } from '../staffCode';

class MemoryStorage implements Storage {
  private items = new Map<string, string>();
  get length() { return this.items.size; }
  clear() { this.items.clear(); }
  getItem(key: string) { return this.items.get(key) ?? null; }
  key(index: number) { return [...this.items.keys()][index] ?? null; }
  removeItem(key: string) { this.items.delete(key); }
  setItem(key: string, value: string) { this.items.set(key, value); }
}

describe('staff code helpers', () => {
  it('remembers and forgets the code', () => {
    const storage = new MemoryStorage();
    storage.setItem('whitepad.staffCode', 'legacy');
    expect(readRememberedStaffCode(storage)).toBe('');
    rememberStaffCode('Blue-Kite-42', storage);
    expect(readRememberedStaffCode(storage)).toBe('Blue-Kite-42');
    rememberStaffCode(null, storage);
    storage.setItem('whitepad.staffCode', 'legacy');
    expect(readRememberedStaffCode(storage)).toBe('');
  });

  it("pulls the server's message out of SignalR's wrapper", () => {
    const err = new Error("An unexpected error occurred invoking 'CreateRoomWithCode' on the server. HubException: That staff code isn't right.");
    expect(hubErrorMessage(err)).toBe("That staff code isn't right.");
    expect(hubErrorMessage(new Error('Network down'))).toBeNull();
    expect(hubErrorMessage(undefined)).toBeNull();
  });
});
