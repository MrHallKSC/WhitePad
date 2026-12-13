import { describe, expect, it } from 'vitest';
import {
  countdownSecondsLeft,
  PENS_UP,
  pensDownFromJoin,
  pensDownFromMessage,
  pensDownState,
} from '../pensDown';

describe('pens down countdown', () => {
  const now = 1_000_000;

  it('has no countdown when pens are up, or down straight away', () => {
    expect(pensDownState(false, 10, now)).toEqual(PENS_UP);
    expect(pensDownFromMessage({ isFrozen: true }, now)).toEqual({ isFrozen: true, countdownEndsAt: null });
    expect(countdownSecondsLeft(pensDownFromMessage({ isFrozen: true, countdownSeconds: 0 }, now), now)).toBe(0);
  });

  it('counts down from the seconds the server sent, on this device’s clock', () => {
    const state = pensDownFromMessage({ isFrozen: true, countdownSeconds: 10 }, now);
    expect(state.countdownEndsAt).toBe(now + 10_000);
    expect(countdownSecondsLeft(state, now)).toBe(10);
    expect(countdownSecondsLeft(state, now + 200)).toBe(10); // rounds up
    expect(countdownSecondsLeft(state, now + 9_001)).toBe(1);
    expect(countdownSecondsLeft(state, now + 10_000)).toBe(0);
    expect(countdownSecondsLeft(state, now + 60_000)).toBe(0);
  });

  it('picks up a countdown that is already running when joining or resuming', () => {
    const state = pensDownFromJoin({
      success: true,
      roomSettings: { isLocked: false, isFrozen: true, maxStudents: 28 },
      freezeCountdownSeconds: 4,
    }, now);
    expect(countdownSecondsLeft(state, now)).toBe(4);
    expect(pensDownFromJoin({ success: true }, now)).toEqual(PENS_UP);
  });
});
