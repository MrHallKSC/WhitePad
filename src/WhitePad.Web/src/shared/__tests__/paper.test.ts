import { describe, expect, it } from 'vitest';
import { PAPER_OPTIONS, isPaperColor, paperFor } from '../paper';

describe('paper colours', () => {
  it('offers white, buff and the coloured-overlay tints, in the same order as the iPad app', () => {
    expect(PAPER_OPTIONS.map(option => option.value)).toEqual(
      ['white', 'buff', 'yellow', 'blue', 'green', 'pink', 'lilac', 'grey'],
    );
  });

  it('falls back to white for a colour it does not know', () => {
    expect(paperFor('tartan').value).toBe('white');
    expect(paperFor(undefined).fill).toBe('#FFFFFF');
    expect(isPaperColor('lilac')).toBe(true);
    expect(isPaperColor('tartan')).toBe(false);
  });

  it('gives every paper lines and dots darker than the paper', () => {
    const lightness = (hex: string) => {
      const n = parseInt(hex.slice(1), 16);
      return ((n >> 16) & 255) + ((n >> 8) & 255) + (n & 255);
    };
    for (const option of PAPER_OPTIONS) {
      expect(lightness(option.line)).toBeLessThan(lightness(option.fill));
      expect(lightness(option.dot)).toBeLessThan(lightness(option.line));
    }
  });
});
