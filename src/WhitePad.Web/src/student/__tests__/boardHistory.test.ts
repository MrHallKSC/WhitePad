import { describe, expect, it } from 'vitest';
import {
  addItem, commitErase, historyFromSaved, historyHasInk, isBoardAction, redo, referencedIds, restoreNeedsReplay,
  takeOff, undo, EMPTY_HISTORY, type BoardHistory, type ErasedItem,
} from '../boardHistory';

function draw(...ids: string[]): BoardHistory {
  return ids.reduce((history, id) => addItem(history, id).history, EMPTY_HISTORY);
}

function erase(history: BoardHistory, ...ids: string[]) {
  const order = [...history.order];
  const items: ErasedItem[] = [];
  for (const id of ids) {
    const item = takeOff(order, id);
    if (item) items.push(item);
  }
  return commitErase(history, order, items);
}

describe('boardHistory', () => {
  it('undoes and redoes drawing one item at a time', () => {
    const history = draw('a', 'b');
    const undone = undo(history)!;
    expect(undone.history.order).toEqual(['a']);
    expect(undone.change).toEqual({ kind: 'removed', ids: ['b'] });
    const redone = redo(undone.history)!;
    expect(redone.history.order).toEqual(['a', 'b']);
    expect(redone.change).toEqual({ kind: 'restored', ids: ['b'] });
  });

  it('erasing is one undo step that puts everything back where it was', () => {
    const { history } = erase(draw('a', 'b', 'c', 'd'), 'c', 'a');
    expect(history.order).toEqual(['b', 'd']);
    expect(history.undo).toHaveLength(5);

    const undone = undo(history)!;
    expect(undone.history.order).toEqual(['a', 'b', 'c', 'd']);
    expect(undone.change).toEqual({ kind: 'restored', ids: ['c', 'a'] });

    const redone = redo(undone.history)!;
    expect(redone.history.order).toEqual(['b', 'd']);
    expect(redone.change).toEqual({ kind: 'removed', ids: ['c', 'a'] });
    expect(undo(redone.history)!.history.order).toEqual(['a', 'b', 'c', 'd']);
  });

  it('a sweep that touches nothing adds no undo step', () => {
    const history = draw('a');
    expect(erase(history).history).toEqual(history);
  });

  it('drawing after an undo clears redo and drops what only redo needed', () => {
    const { history: erased } = erase(draw('a', 'b'), 'a');
    const afterUndo = undo(undo(erased)!.history)!.history; // erase undone, then 'b' undone
    expect(afterUndo.redo).toHaveLength(2);
    const { history, dropped } = addItem(afterUndo, 'c');
    expect(history.redo).toEqual([]);
    expect(dropped).toEqual(['b']);
    expect(referencedIds(history)).toEqual(new Set(['a', 'c']));
  });

  it('keeps an erased item while its erase can still be undone', () => {
    const { history, dropped } = erase(draw('a', 'b'), 'a');
    expect(dropped).toEqual([]);
    expect(referencedIds(history).has('a')).toBe(true);
    expect(historyHasInk(erase(draw('a'), 'a').history)).toBe(true);
    expect(historyHasInk(EMPTY_HISTORY)).toBe(false);
  });

  it('replays the board only when a later "part of a stroke" erase would be lost', () => {
    const isAreaEraser = (id: string) => id.startsWith('rub');
    expect(restoreNeedsReplay(['a', 'b', 'c'], ['a'], isAreaEraser)).toBe(false);
    expect(restoreNeedsReplay(['a', 'rub1', 'c'], ['a'], isAreaEraser)).toBe(true);
    expect(restoreNeedsReplay(['rub1', 'a', 'c'], ['a'], isAreaEraser)).toBe(false);
  });

  it('reads boards saved before erase steps existed, and drops steps with missing items', () => {
    const known = (id: string) => id !== 'gone';
    expect(historyFromSaved(['a', 'gone', 'b'], undefined, undefined, ['c'], known)).toEqual({
      order: ['a', 'b'],
      undo: [{ kind: 'add', id: 'a' }, { kind: 'add', id: 'b' }],
      redo: [{ kind: 'add', id: 'c' }],
    });
    const saved = historyFromSaved(
      ['b'],
      [{ kind: 'add', id: 'a' }, { kind: 'erase', items: [{ id: 'gone', index: 0 }] }],
      [],
      [],
      known,
    );
    expect(saved.undo).toEqual([{ kind: 'add', id: 'a' }]);
  });

  it('recognises saved steps', () => {
    expect(isBoardAction({ kind: 'add', id: 'a' })).toBe(true);
    expect(isBoardAction({ kind: 'erase', items: [{ id: 'a', index: 2 }] })).toBe(true);
    expect(isBoardAction({ kind: 'erase', items: [{ id: 'a', index: -1 }] })).toBe(false);
    expect(isBoardAction({ kind: 'move', id: 'a' })).toBe(false);
    expect(isBoardAction(null)).toBe(false);
  });
});
