import { describe, expect, it } from 'vitest';
import { APP_VERSION, formatVersion } from '../version';

describe('version', () => {
  it('comes from the VERSION file', () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('formats with and without a build commit', () => {
    expect(formatVersion('0.4.0', 'abc1234')).toBe('v0.4.0 · abc1234');
    expect(formatVersion('0.4.0', '')).toBe('v0.4.0');
  });
});
