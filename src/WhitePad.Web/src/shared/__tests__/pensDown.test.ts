import { describe, expect, it } from 'vitest';
import {
  countdownSecondsLeft,
  formatCountdown,
  MAX_PENS_DOWN_SECONDS,
  PENS_DOWN_CHOICES,
  pensDownChoiceLabel,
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

describe('pens down times', () => {
  it('shows seconds under a minute and minutes:seconds from a minute', () => {
    expect(formatCountdown(9)).toBe('9');
    expect(formatCountdown(59)).toBe('59');
    expect(formatCountdown(60)).toBe('1:00');
    expect(formatCountdown(125)).toBe('2:05');
    expect(formatCountdown(300)).toBe('5:00');
  });

  it('labels each choice, all within the server limit', () => {
    expect(PENS_DOWN_CHOICES.map(pensDownChoiceLabel)).toEqual([
      'Straight away', '10 seconds', '30 seconds', '1 minute', '2 minutes', '5 minutes',
    ]);
    expect(Math.max(...PENS_DOWN_CHOICES)).toBeLessThanOrEqual(MAX_PENS_DOWN_SECONDS);
  });
});
