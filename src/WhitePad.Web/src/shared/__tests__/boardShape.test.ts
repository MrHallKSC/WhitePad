import { describe, expect, it } from 'vitest';
import { boardAspectOr, DEFAULT_BOARD_ASPECT, fitBoard, isBoardAspect, nextBoardAspect } from '../boardShape';

describe('fitBoard', () => {
  it('fills an area of the same shape', () => {
    expect(fitBoard(1180, 820, 1180 / 820)).toEqual({ left: 0, top: 0, width: 1180, height: 820 });
  });

  it('puts a landscape board on a portrait screen with margins above and below', () => {
    const rect = fitBoard(820, 1180, 1180 / 820);
    expect(rect.width).toBe(820);
    expect(rect.height).toBeCloseTo(820 * 820 / 1180);
    expect(rect.left).toBe(0);
    expect(rect.top).toBeCloseTo((1180 - rect.height) / 2);
  });

  it('puts a portrait board on a landscape screen with margins at the sides', () => {
    const rect = fitBoard(1200, 600, 0.75);
    expect(rect).toEqual({ left: (1200 - 450) / 2, top: 0, width: 450, height: 600 });
  });

  it('copes with an area not laid out yet', () => {
    expect(fitBoard(0, 0, 1.5)).toEqual({ left: 0, top: 0, width: 0, height: 0 });
  });
});

describe('nextBoardAspect', () => {
  it('an empty board takes the screen shape, also after rotating', () => {
    expect(nextBoardAspect(null, 1.44, false)).toBe(1.44);
    expect(nextBoardAspect(1.44, 0.69, false)).toBe(0.69);
  });

  it('a board with ink keeps its shape when the screen changes', () => {
    expect(nextBoardAspect(1.44, 0.69, true)).toBe(1.44);
  });

  it('a board whose shape was never known takes the screen shape', () => {
    expect(nextBoardAspect(null, 1.33, true)).toBe(1.33);
  });

  it('ignores impossible screen shapes', () => {
    expect(nextBoardAspect(1.33, Number.NaN, false)).toBe(1.33);
    expect(nextBoardAspect(1.33, 10, false)).toBe(1.33);
  });
});

describe('boardAspectOr', () => {
  it('falls back to 4:3 for unknown shapes', () => {
    expect(boardAspectOr(undefined)).toBe(DEFAULT_BOARD_ASPECT);
    expect(boardAspectOr(null)).toBe(DEFAULT_BOARD_ASPECT);
    expect(boardAspectOr(0.01)).toBe(DEFAULT_BOARD_ASPECT);
    expect(boardAspectOr(1.44)).toBe(1.44);
    expect(isBoardAspect('1.4')).toBe(false);
  });
});
