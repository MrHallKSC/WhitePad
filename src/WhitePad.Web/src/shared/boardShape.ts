/**
 * Board shape: each board has the shape (width / height) of the screen it was
 * started on. Points are fractions of the board, so the shape has to travel
 * with the board: the teacher's tiles draw each board at its own shape, and a
 * student who rotates their iPad mid-answer keeps their board's shape, fitted
 * onto the new screen with margins. An empty board takes the screen's shape.
 */

/** Shown for boards whose shape isn't known (older iPad apps): an iPad screen. */
export const DEFAULT_BOARD_ASPECT = 4 / 3;

/** The server refuses shapes outside this range (WhiteboardHub.SetBoardAspect). */
export const MIN_BOARD_ASPECT = 0.25;
export const MAX_BOARD_ASPECT = 4;

/** Plain margin around a board that doesn't fill its space. */
export const BOARD_MARGIN_COLOR = '#e3e6eb';

export interface BoardRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function isBoardAspect(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= MIN_BOARD_ASPECT && value <= MAX_BOARD_ASPECT;
}

/** The board's shape, or the default if it isn't known or makes no sense. */
export function boardAspectOr(value: unknown, fallback = DEFAULT_BOARD_ASPECT): number {
  return isBoardAspect(value) ? value : fallback;
}

/** The largest rect of the board's shape that fits the area, centred. */
export function fitBoard(areaWidth: number, areaHeight: number, aspect: number): BoardRect {
  if (areaWidth <= 0 || areaHeight <= 0) return { left: 0, top: 0, width: 0, height: 0 };
  const areaAspect = areaWidth / areaHeight;
  if (Math.abs(areaAspect - aspect) / aspect < 0.001) return { left: 0, top: 0, width: areaWidth, height: areaHeight };
  if (areaAspect > aspect) {
    const width = areaHeight * aspect;
    return { left: (areaWidth - width) / 2, top: 0, width, height: areaHeight };
  }
  const height = areaWidth / aspect;
  return { left: 0, top: (areaHeight - height) / 2, width: areaWidth, height };
}

/**
 * The board's shape after the screen changed: an empty board (nothing drawn,
 * nothing to redo) takes the screen's shape; one with ink keeps its own.
 */
export function nextBoardAspect(current: number | null, screenAspect: number, boardHasInk: boolean): number | null {
  if (!isBoardAspect(screenAspect)) return current;
  if (current !== null && boardHasInk) return current;
  return current !== null && Math.abs(current - screenAspect) < 1e-6 ? current : screenAspect;
}
