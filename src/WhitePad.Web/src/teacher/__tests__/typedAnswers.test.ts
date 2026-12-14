import { describe, expect, it } from 'vitest';
import {
  applyClearToBoard,
  applyInputModeToBoard,
  applyStrokeBatchToBoard,
  applyTextToBoard,
  emptyTeacherBoard,
} from '../teacherBoardState';
import { wrapText } from '../boardRender';

// One unit per character, so widths are easy to reason about.
const measure = (s: string) => s.length;

describe('typed answers on the teacher board', () => {
  it('starts drawing, with no text', () => {
    const board = emptyTeacherBoard();
    expect(board.inputMode).toBe('draw');
    expect(board.text).toBe('');
  });

  it('keeps the latest text and mode, and only known modes', () => {
    let board = applyTextToBoard(emptyTeacherBoard(), 'x = 4');
    board = applyInputModeToBoard(board, 'type');
    expect(board).toMatchObject({ text: 'x = 4', inputMode: 'type' });

    expect(applyInputModeToBoard(board, 'sing').inputMode).toBe('draw');
  });

  it('returns the same board when nothing changed (no tile redraw)', () => {
    const board = applyTextToBoard(emptyTeacherBoard(), 'same');
    expect(applyTextToBoard(board, 'same')).toBe(board);
    expect(applyInputModeToBoard(board, 'draw')).toBe(board);
  });

  it('a clear wipes the drawing and the typed answer but keeps the mode', () => {
    let board = applyStrokeBatchToBoard(emptyTeacherBoard(), {
      studentId: 's', strokeId: 'a', points: [{ x: 0.1, y: 0.1, pressure: 0.5 }], color: '#000', lineWidth: 2, isComplete: true,
    });
    board = applyInputModeToBoard(applyTextToBoard(board, 'hello'), 'type');

    const cleared = applyClearToBoard(board, { studentId: 's' });

    expect(cleared.drawOrder).toEqual([]);
    expect(cleared.text).toBe('');
    expect(cleared.inputMode).toBe('type');
  });
});

describe('wrapText', () => {
  it('fits words to the line width', () => {
    expect(wrapText('the cat sat on the mat', 7, measure)).toEqual(['the cat', 'sat on', 'the mat']);
  });

  it("keeps the student's line breaks, including blank lines in the middle", () => {
    expect(wrapText('a\n\nb', 10, measure)).toEqual(['a', '', 'b']);
  });

  it('breaks a word longer than the line', () => {
    expect(wrapText('abcdefghij', 4, measure)).toEqual(['abcd', 'efgh', 'ij']);
  });

  it('drops trailing empty lines (a newline just typed)', () => {
    expect(wrapText('answer\n\n', 10, measure)).toEqual(['answer']);
  });

  it('breaks a 2000-character unspaced word in O(N log N) measure calls and respects maxLines', () => {
    let calls = 0;
    const countedMeasure = (s: string) => {
      calls++;
      return s.length;
    };
    const longWord = 'a'.repeat(2000);

    const full = wrapText(longWord, 20, countedMeasure);
    expect(full).toHaveLength(100);
    expect(full.every(line => line.length === 20)).toBe(true);
    expect(calls).toBeLessThan(2000);

    calls = 0;
    const capped = wrapText(longWord, 20, countedMeasure, 5);
    expect(capped.length).toBeGreaterThan(5);
    expect(capped.length).toBeLessThanOrEqual(7);
    expect(calls).toBeLessThan(150);
  });
});
