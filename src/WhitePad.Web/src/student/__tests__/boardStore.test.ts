import { describe, expect, it } from 'vitest';
import {
  MAX_BOARD_AGE_MS,
  clearSavedBoard,
  compactPoints,
  loadBoard,
  saveBoard,
  strokeForSaving,
  strokeFromSaved,
  type LiveStroke,
  type SavedBoard,
} from '../boardStore';

/** In-memory Storage, optionally refusing writes above a size (like a full localStorage). */
class MemoryStorage implements Storage {
  private items = new Map<string, string>();
  constructor(private readonly maxChars = Infinity) {}
  get length() { return this.items.size; }
  clear() { this.items.clear(); }
  getItem(key: string) { return this.items.get(key) ?? null; }
  key(index: number) { return [...this.items.keys()][index] ?? null; }
  removeItem(key: string) { this.items.delete(key); }
  setItem(key: string, value: string) {
    const used = [...this.items].reduce((n, [k, v]) => n + (k === key ? 0 : k.length + v.length), 0);
    if (used + key.length + value.length > this.maxChars) throw new DOMException('full', 'QuotaExceededError');
    this.items.set(key, value);
  }
}

const NOW = 1_800_000_000_000;

function board(overrides: Partial<SavedBoard> = {}): SavedBoard {
  return {
    v: 1,
    savedAt: NOW,
    history: [],
    undone: [],
    strokes: [],
    shapes: [],
    background: 'none',
    paperColor: 'white',
    color: '#000000',
    thickness: 2,
    tool: 'pen',
    confidence: 'none',
    answeredQuestion: null,
    ...overrides,
  };
}

const eraser: LiveStroke = {
  strokeId: 's1-eraser-1',
  color: '__WHITEPAD_ERASER__',
  lineWidth: 8,
  isEraser: true,
  batches: [
    { studentId: 's1', strokeId: 's1-eraser-1', points: [{ x: 0.123456789, y: 0.5, pressure: 0.51234 }], color: '__WHITEPAD_ERASER__', lineWidth: -8, isEraser: true, backgroundType: 'lined', paperColor: 'buff', isComplete: false },
    { studentId: 's1', strokeId: 's1-eraser-1', points: [{ x: 0.2, y: 0.6, pressure: 0.5 }, { x: 0.3, y: 0.7, pressure: 0.5 }], color: '__WHITEPAD_ERASER__', lineWidth: -8, isEraser: true, backgroundType: 'lined', paperColor: 'buff', isComplete: true },
  ],
};

describe('boardStore', () => {
  it('saves and loads a board per room', () => {
    const storage = new MemoryStorage();
    const saved = board({ history: ['a'], color: '#ff0000', confidence: 'amber' });

    expect(saveBoard('room-1', saved, storage)).toBe(true);

    expect(loadBoard('room-1', storage, NOW)).toEqual(saved);
    expect(loadBoard('room-2', storage, NOW)).toBeNull();
  });

  it('forgets a cleared board', () => {
    const storage = new MemoryStorage();
    saveBoard('room-1', board(), storage);
    clearSavedBoard('room-1', storage);
    expect(loadBoard('room-1', storage, NOW)).toBeNull();
  });

  it('drops boards older than a day, and anything unreadable', () => {
    const storage = new MemoryStorage();
    saveBoard('old', board({ savedAt: NOW - MAX_BOARD_AGE_MS - 1 }), storage);
    saveBoard('recent', board({ savedAt: NOW - 1000 }), storage);
    storage.setItem('whitepad.board.broken', '{not json');
    storage.setItem('whitepad.studentSession.x', 'kept'); // Not a board: left alone.

    expect(loadBoard('recent', storage, NOW)).not.toBeNull();

    expect(storage.getItem('whitepad.board.old')).toBeNull();
    expect(storage.getItem('whitepad.board.broken')).toBeNull();
    expect(storage.getItem('whitepad.studentSession.x')).toBe('kept');
  });

  it('makes room by dropping other rooms’ boards when storage is full', () => {
    const storage = new MemoryStorage(3000);
    const bigStroke = { ...strokeForSaving(eraser)!, points: Array.from({ length: 40 }, () => ({ x: 0.1234, y: 0.5678, pressure: 0.5 })) };
    expect(saveBoard('other-room', board({ strokes: [bigStroke] }), storage)).toBe(true);

    expect(saveBoard('this-room', board({ strokes: [bigStroke] }), storage)).toBe(true);

    expect(loadBoard('this-room', storage, NOW)).not.toBeNull();
    expect(storage.getItem('whitepad.board.other-room')).toBeNull();
  });

  it('reports a board too big to store at all', () => {
    const storage = new MemoryStorage(100);
    expect(saveBoard('room-1', board(), storage)).toBe(false);
  });

  it('rounds points to a size that is still sub-pixel', () => {
    expect(compactPoints([{ x: 0.123456789, y: 0.98765, pressure: 0.51234 }]))
      .toEqual([{ x: 0.1235, y: 0.9877, pressure: 0.512 }]);
  });

  it('keeps a stroke exactly as it was sent (eraser colour and negative width) through a save', () => {
    const saved = strokeForSaving(eraser)!;
    expect(saved.points).toHaveLength(3);

    const restored = strokeFromSaved(JSON.parse(JSON.stringify(saved)), 's1', 2);

    expect(restored).toMatchObject({ strokeId: 's1-eraser-1', color: '__WHITEPAD_ERASER__', lineWidth: 8, isEraser: true });
    expect(restored.batches).toHaveLength(2); // re-chunked by 2 points
    expect(restored.batches[0]).toMatchObject({ lineWidth: -8, isEraser: true, backgroundType: 'lined', paperColor: 'buff', isComplete: false });
    expect(restored.batches[1].isComplete).toBe(true);
    expect(restored.batches.flatMap(b => b.points)).toEqual([
      { x: 0.1235, y: 0.5, pressure: 0.512 },
      { x: 0.2, y: 0.6, pressure: 0.5 },
      { x: 0.3, y: 0.7, pressure: 0.5 },
    ]);
  });

  it('skips a stroke with nothing sent yet', () => {
    expect(strokeForSaving({ ...eraser, batches: [] })).toBeNull();
  });
});
