import { describe, expect, it } from 'vitest';
import { formatUptime } from '../serverStatus';

describe('formatUptime', () => {
  it('shows seconds, minutes, hours and days', () => {
    expect(formatUptime(0)).toBe('0s');
    expect(formatUptime(12)).toBe('12s');
    expect(formatUptime(249)).toBe('4m 09s');
    expect(formatUptime(2 * 3600 + 5 * 60 + 7)).toBe('2h 05m');
    expect(formatUptime(3 * 86400 + 4 * 3600 + 59)).toBe('3d 4h');
  });

  it('treats negative or fractional input sensibly', () => {
    expect(formatUptime(-5)).toBe('0s');
    expect(formatUptime(59.9)).toBe('59s');
  });
});
