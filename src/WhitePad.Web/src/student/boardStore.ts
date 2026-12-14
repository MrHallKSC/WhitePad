import type { BackgroundType, PaperColor, Shape, StrokeBatch, StrokePoint } from '../shared/types/messages';
import type { BoardAction } from './boardHistory';

/**
 * Keeps a student's board in this browser (localStorage), so a refresh, a
 * closed tab or Safari reloading a backgrounded page brings the drawing back
 * instead of a blank board. The restored board is then replayed to the
 * teacher as usual.
 *
 * The server still stores no drawings: this copy lives only on the student's
 * device, one board per room. localStorage (not IndexedDB) because it writes
 * synchronously, so a save on `pagehide` completes before the page goes.
 */

export type ConfidenceLevel = 'none' | 'red' | 'amber' | 'green';
export type SavedTool = 'pen' | 'eraser' | 'line' | 'rectangle' | 'circle' | 'arrow' | 'axesL' | 'axesCross';

/** The per-message fields of a stroke as sent to the server (an eraser sends a sentinel colour and negative width). */
export type SavedBatchStyle = Pick<StrokeBatch, 'color' | 'lineWidth' | 'backgroundType' | 'paperColor' | 'isEraser'>;

export interface SavedStroke {
  strokeId: string;
  color: string;
  lineWidth: number;
  isEraser: boolean;
  batch: SavedBatchStyle;
  points: StrokePoint[];
}

export interface SavedBoard {
  v: 1;
  savedAt: number;
  /** Strokes and shapes on the board, oldest first. */
  history: string[];
  /** Undone additions, for redo (boards saved before 0.25.0 had only these). */
  undone: string[];
  /** Undo steps, oldest first: additions and eraser sweeps (from 0.25.0). */
  undoActions?: BoardAction[];
  /** Redo steps, the next one last (from 0.25.0). */
  redoActions?: BoardAction[];
  strokes: SavedStroke[];
  shapes: Shape[];
  background: BackgroundType;
  paperColor: PaperColor;
  color: string;
  thickness: number;
  tool: SavedTool;
  confidence: ConfidenceLevel;
  /** The question the student marked as answered, if any. */
  answeredQuestion: string | null;
  /** Drawing or typing (missing in boards saved before type mode: drawing). */
  inputMode?: 'draw' | 'type';
  /** The typed answer. */
  text?: string;
  /** The board's shape, width / height (missing in boards saved before 0.19.0). */
  boardAspect?: number;
}

/** Boards untouched for longer than this are removed (rooms expire after 12 hours idle). */
export const MAX_BOARD_AGE_MS = 24 * 60 * 60 * 1000;

const KEY_PREFIX = 'whitepad.board.';
const boardKey = (roomId: string) => `${KEY_PREFIX}${roomId}`;

// 4 decimal places is 0.2 px on a 2000 px canvas: invisible, and it roughly
// halves the stored size compared with full doubles.
const round = (n: number, places: number) => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

export function compactPoints(points: StrokePoint[]): StrokePoint[] {
  return points.map(p => ({ x: round(p.x, 4), y: round(p.y, 4), pressure: round(p.pressure ?? 0.5, 3) }));
}

/** What a stored stroke looks like in DrawingPage. */
export interface LiveStroke {
  strokeId: string;
  batches: StrokeBatch[];
  color: string;
  lineWidth: number;
  isEraser: boolean;
}

/** Null for a stroke with nothing sent yet (nothing to keep). */
export function strokeForSaving(stroke: LiveStroke): SavedStroke | null {
  const first = stroke.batches[0];
  if (!first) return null;
  return {
    strokeId: stroke.strokeId,
    color: stroke.color,
    lineWidth: stroke.lineWidth,
    isEraser: stroke.isEraser,
    batch: {
      color: first.color,
      lineWidth: first.lineWidth,
      backgroundType: first.backgroundType,
      paperColor: first.paperColor,
      isEraser: first.isEraser,
    },
    points: compactPoints(stroke.batches.flatMap(b => b.points)),
  };
}

/**
 * Turns a saved stroke back into the batches DrawingPage keeps: split into
 * chunks so a redo resends it in messages of a sensible size.
 */
export function strokeFromSaved(saved: SavedStroke, studentId: string, chunkPoints: number): LiveStroke {
  const batches: StrokeBatch[] = [];
  for (let i = 0; i < saved.points.length || i === 0; i += chunkPoints) {
    batches.push({
      ...saved.batch,
      studentId,
      strokeId: saved.strokeId,
      points: saved.points.slice(i, i + chunkPoints),
      isComplete: i + chunkPoints >= saved.points.length,
    });
  }
  return { strokeId: saved.strokeId, color: saved.color, lineWidth: saved.lineWidth, isEraser: saved.isEraser, batches };
}

function isSavedBoard(value: unknown): value is SavedBoard {
  if (!value || typeof value !== 'object') return false;
  const b = value as Partial<SavedBoard>;
  return b.v === 1
    && typeof b.savedAt === 'number'
    && Array.isArray(b.history)
    && Array.isArray(b.undone)
    && Array.isArray(b.strokes)
    && Array.isArray(b.shapes);
}

/** Removes saved boards older than MAX_BOARD_AGE_MS (other rooms' included). */
export function pruneOldBoards(storage: Storage = window.localStorage, now = Date.now()): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(KEY_PREFIX)) keys.push(key);
    }
    for (const key of keys) {
      try {
        const parsed: unknown = JSON.parse(storage.getItem(key) ?? 'null');
        if (!isSavedBoard(parsed) || now - parsed.savedAt > MAX_BOARD_AGE_MS) storage.removeItem(key);
      } catch {
        storage.removeItem(key);
      }
    }
  } catch {
    // Storage unavailable (private mode, blocked): nothing to prune.
  }
}

export function loadBoard(roomId: string, storage: Storage = window.localStorage, now = Date.now()): SavedBoard | null {
  pruneOldBoards(storage, now);
  try {
    const parsed: unknown = JSON.parse(storage.getItem(boardKey(roomId)) ?? 'null');
    return isSavedBoard(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Saves the board. Returns false if it couldn't be stored (storage blocked or
 * full even after removing other rooms' boards); drawing carries on regardless.
 */
export function saveBoard(roomId: string, board: SavedBoard, storage: Storage = window.localStorage): boolean {
  const json = JSON.stringify(board);
  try {
    storage.setItem(boardKey(roomId), json);
    return true;
  } catch {
    // Probably full: make room by dropping other rooms' boards, then retry once.
    try {
      for (let i = storage.length - 1; i >= 0; i--) {
        const key = storage.key(i);
        if (key?.startsWith(KEY_PREFIX) && key !== boardKey(roomId)) storage.removeItem(key);
      }
      storage.setItem(boardKey(roomId), json);
      return true;
    } catch {
      return false;
    }
  }
}

export function clearSavedBoard(roomId: string, storage: Storage = window.localStorage): void {
  try {
    storage.removeItem(boardKey(roomId));
  } catch {
    // Ignore storage failures.
  }
}
