import { describe, expect, it } from 'vitest';
import {
  applyClearToBoard,
  applyStrokeBatchesToBoard,
  applyStrokeBatchToBoard,
  applyUndoToBoard,
  emptyTeacherBoard,
  ERASER_COLOR_SENTINEL,
  isEraserBatch,
} from '../teacherBoardState';
import { StrokeBatch } from '../../shared/types/messages';

function stroke(overrides: Partial<StrokeBatch>): StrokeBatch {
  return {
    studentId: 'student-1',
    strokeId: 'stroke-1',
    points: [{ x: 0.1, y: 0.2, pressure: 0.5 }],
    color: '#000000',
    lineWidth: 2,
    isComplete: false,
    ...overrides,
  };
}

describe('teacherBoardState', () => {
  it('keeps eraser strokes in replay order after earlier drawing', () => {
    let board = emptyTeacherBoard();

    board = applyStrokeBatchToBoard(board, stroke({ strokeId: 'draw-1' }));
    board = applyStrokeBatchToBoard(board, stroke({
      strokeId: 'erase-1',
      color: ERASER_COLOR_SENTINEL,
      lineWidth: -8,
      isEraser: true,
    }));

    expect(board.drawOrder).toEqual(['draw-1', 'erase-1']);
    expect(isEraserBatch(board.strokes['erase-1'])).toBe(true);
  });

  it('appends continuation batches without duplicating draw order', () => {
    let board = emptyTeacherBoard();

    board = applyStrokeBatchToBoard(board, stroke({ strokeId: 'draw-1' }));
    board = applyStrokeBatchToBoard(board, stroke({
      strokeId: 'draw-1',
      points: [{ x: 0.3, y: 0.4, pressure: 0.5 }],
      isComplete: true,
    }));

    expect(board.drawOrder).toEqual(['draw-1']);
    expect(board.strokes['draw-1'].points).toHaveLength(2);
    expect(board.strokes['draw-1'].isComplete).toBe(true);
  });

  it('can undo and clear stored teacher board state', () => {
    let board = emptyTeacherBoard();
    board = applyStrokeBatchToBoard(board, stroke({ strokeId: 'draw-1' }));
    board = applyStrokeBatchToBoard(board, stroke({ strokeId: 'draw-2' }));

    board = applyUndoToBoard(board, { studentId: 'student-1', strokeId: 'draw-1' });

    expect(board.drawOrder).toEqual(['draw-2']);
    expect(board.strokes['draw-1']).toBeUndefined();

    board = applyClearToBoard(board, { studentId: 'student-1' });

    expect(board.drawOrder).toEqual([]);
    expect(board.strokes).toEqual({});
  });

  it('creates a fresh empty board for reconnect clearing', () => {
    let board = emptyTeacherBoard();
    board = applyStrokeBatchToBoard(board, stroke({ strokeId: 'draw-1' }));

    board = emptyTeacherBoard();

    expect(board.drawOrder).toEqual([]);
    expect(board.strokes).toEqual({});
    expect(board.shapes).toEqual({});
  });

  it('coalesces multiple batches in one frame with identical result and tracks resetVersion', () => {
    const batches = [
      stroke({ strokeId: 'draw-1', points: [{ x: 0.1, y: 0.1, pressure: 0.5 }], isComplete: false }),
      stroke({ strokeId: 'draw-1', points: [{ x: 0.2, y: 0.2, pressure: 0.6 }], isComplete: false }),
      stroke({ strokeId: 'draw-1', points: [{ x: 0.3, y: 0.3, pressure: 0.7 }], isComplete: true }),
      stroke({ strokeId: 'draw-2', points: [{ x: 0.4, y: 0.4, pressure: 0.5 }], isComplete: true }),
    ];

    const batched = applyStrokeBatchesToBoard(emptyTeacherBoard(), batches);
    let sequential = emptyTeacherBoard();
    for (const b of batches) sequential = applyStrokeBatchToBoard(sequential, b);

    expect(batched.drawOrder).toEqual(sequential.drawOrder);
    expect(batched.strokes).toEqual(sequential.strokes);
    expect(batched.resetVersion ?? 0).toBe(0);

    // Editing a non-tail stroke bumps resetVersion so incremental canvas redraws fall back.
    const outOfOrder = applyStrokeBatchToBoard(batched, stroke({
      strokeId: 'draw-1',
      points: [{ x: 0.35, y: 0.35, pressure: 0.5 }],
      isComplete: true,
    }));
    expect(outOfOrder.resetVersion).toBeGreaterThan(batched.resetVersion ?? 0);
  });

  it('marks an existing stroke complete when an empty completion batch arrives', () => {
    const incomplete = applyStrokeBatchToBoard(
      emptyTeacherBoard(),
      stroke({ strokeId: 'tap-1', points: [{ x: 0.5, y: 0.5, pressure: 0.5 }], isComplete: false }),
    );
    expect(incomplete.strokes['tap-1'].isComplete).toBe(false);

    const completedSingle = applyStrokeBatchToBoard(
      incomplete,
      stroke({ strokeId: 'tap-1', points: [], isComplete: true }),
    );
    expect(completedSingle.strokes['tap-1'].isComplete).toBe(true);
    expect(completedSingle.resetVersion ?? 0).toBe(0);

    const completedBatched = applyStrokeBatchesToBoard(emptyTeacherBoard(), [
      stroke({ strokeId: 'tap-2', points: [{ x: 0.2, y: 0.2, pressure: 0.5 }], isComplete: false }),
      stroke({ strokeId: 'tap-2', points: [], isComplete: true }),
    ]);
    expect(completedBatched.strokes['tap-2'].isComplete).toBe(true);
  });
});
