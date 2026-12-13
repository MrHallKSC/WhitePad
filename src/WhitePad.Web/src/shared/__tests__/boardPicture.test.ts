import { describe, expect, it } from 'vitest';
import { pictureRect, pictureUrl } from '../boardPicture';

describe('board pictures', () => {
  it('fits a wide picture across the 4:3 board, centred up and down', () => {
    const rect = pictureRect(1600, 600, 4 / 3);
    expect(rect.x).toBe(0);
    expect(rect.width).toBe(1);
    expect(rect.height).toBeCloseTo((4 / 3) / (1600 / 600));
    expect(rect.y).toBeCloseTo((1 - rect.height) / 2);
  });

  it('fits a tall picture top to bottom, centred across', () => {
    const rect = pictureRect(600, 1200, 4 / 3);
    expect(rect.y).toBe(0);
    expect(rect.height).toBe(1);
    expect(rect.width).toBeCloseTo(0.5 / (4 / 3));
    expect(rect.x).toBeCloseTo((1 - rect.width) / 2);
  });

  it('fills the board exactly when it is 4:3, and copes with no size', () => {
    expect(pictureRect(800, 600, 4 / 3)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(pictureRect(0, 0, 4 / 3)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });

  it('fits the board it is on, whatever its shape, without stretching', () => {
    // A 4:3 picture on a portrait board: full width, centred up and down.
    const portrait = pictureRect(800, 600, 0.75);
    expect(portrait.width).toBe(1);
    expect(portrait.height).toBeCloseTo(0.75 / (800 / 600));
    // On a wider landscape board (a newer iPad): full height, centred across.
    const wide = pictureRect(800, 600, 1.44);
    expect(wide.height).toBe(1);
    expect(wide.width).toBeCloseTo((4 / 3) / 1.44);
  });

  it('loads from the server by id', () => {
    expect(pictureUrl('abc123')).toBe('/api/pictures/abc123');
  });
});
