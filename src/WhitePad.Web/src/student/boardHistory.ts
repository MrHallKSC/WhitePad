/**
 * The student's board as a list of strokes and shapes, with undo and redo.
 *
 * `order` is what is on the board now, oldest first (drawn in that order).
 * Each undo step is either a stroke or shape that was added, or a sweep of
 * the eraser that took whole strokes and shapes off the board. An erase
 * remembers where each item was, so undoing it puts them back exactly where
 * they were. The same model is in the iPad app (BoardHistory.swift).
 */

export type BoardAction =
  | { kind: 'add'; id: string }
  | { kind: 'erase'; items: ErasedItem[] };

/** An item the eraser took off, and its place in `order` when it was taken. */
export interface ErasedItem {
  id: string;
  index: number;
}

export interface BoardHistory {
  order: string[];
  undo: BoardAction[];
  redo: BoardAction[];
}

export const EMPTY_HISTORY: BoardHistory = { order: [], undo: [], redo: [] };

/** What an undo or redo did to the board. */
export type HistoryChange =
  | { kind: 'removed'; ids: string[] }
  | { kind: 'restored'; ids: string[] };

/** Every stroke or shape id the history still needs (on the board or for undo/redo). */
export function referencedIds(history: BoardHistory): Set<string> {
  const ids = new Set(history.order);
  for (const action of [...history.undo, ...history.redo]) {
    if (action.kind === 'add') ids.add(action.id);
    else action.items.forEach(item => ids.add(item.id));
  }
  return ids;
}

/** Anything drawn, or anything to undo or redo. */
export function historyHasInk(history: BoardHistory): boolean {
  return history.order.length > 0 || history.undo.length > 0 || history.redo.length > 0;
}

/**
 * A new stroke or shape. Clears redo; `dropped` lists the ids nothing refers
 * to any more, so their points can be forgotten.
 */
export function addItem(history: BoardHistory, id: string): { history: BoardHistory; dropped: string[] } {
  const next: BoardHistory = {
    order: [...history.order, id],
    undo: [...history.undo, { kind: 'add', id }],
    redo: [],
  };
  return { history: next, dropped: droppedIds(history, next) };
}

/**
 * Takes one item off the board while the eraser is moving. Returns where it
 * was (keep these for `commitErase`), or null if it wasn't on the board.
 */
export function takeOff(order: string[], id: string): ErasedItem | null {
  const index = order.indexOf(id);
  if (index < 0) return null;
  order.splice(index, 1);
  return { id, index };
}

/** Ends an eraser sweep: one undo step for everything it took off. */
export function commitErase(
  history: BoardHistory,
  order: string[],
  items: ErasedItem[],
): { history: BoardHistory; dropped: string[] } {
  if (items.length === 0) return { history: { ...history, order }, dropped: [] };
  const next: BoardHistory = {
    order,
    undo: [...history.undo, { kind: 'erase', items }],
    redo: [],
  };
  return { history: next, dropped: droppedIds(history, next) };
}

export function undo(history: BoardHistory): { history: BoardHistory; change: HistoryChange } | null {
  const action = history.undo[history.undo.length - 1];
  if (!action) return null;
  const order = [...history.order];
  let change: HistoryChange;
  if (action.kind === 'add') {
    const index = order.lastIndexOf(action.id);
    if (index >= 0) order.splice(index, 1);
    change = { kind: 'removed', ids: [action.id] };
  } else {
    // Put them back in the reverse of the order they came off: each lands
    // exactly where it was.
    for (let i = action.items.length - 1; i >= 0; i--) {
      const item = action.items[i];
      order.splice(Math.min(item.index, order.length), 0, item.id);
    }
    change = { kind: 'restored', ids: action.items.map(item => item.id) };
  }
  return {
    history: { order, undo: history.undo.slice(0, -1), redo: [...history.redo, action] },
    change,
  };
}

export function redo(history: BoardHistory): { history: BoardHistory; change: HistoryChange } | null {
  const action = history.redo[history.redo.length - 1];
  if (!action) return null;
  const order = [...history.order];
  let change: HistoryChange;
  if (action.kind === 'add') {
    order.push(action.id);
    change = { kind: 'restored', ids: [action.id] };
  } else {
    for (const item of action.items) {
      const index = order.indexOf(item.id);
      if (index >= 0) order.splice(index, 1);
    }
    change = { kind: 'removed', ids: action.items.map(item => item.id) };
  }
  return {
    history: { order, undo: [...history.undo, action], redo: history.redo.slice(0, -1) },
    change,
  };
}

/**
 * Restored items go to the end of the teacher's copy when resent. That only
 * looks different if something drawn after them rubs out ink (the "part of a
 * stroke" eraser): then the whole board has to be replayed in order.
 */
export function restoreNeedsReplay(order: string[], restored: string[], isAreaEraser: (id: string) => boolean): boolean {
  const restoredSet = new Set(restored);
  const first = order.findIndex(id => restoredSet.has(id));
  if (first < 0) return false;
  return order.slice(first + 1).some(id => !restoredSet.has(id) && isAreaEraser(id));
}

/** Keeps only steps whose items all still exist (a board restored from storage). */
export function historyFromSaved(
  order: string[],
  undoActions: BoardAction[] | undefined,
  redoActions: BoardAction[] | undefined,
  undoneIds: string[],
  known: (id: string) => boolean,
): BoardHistory {
  const keptOrder = order.filter(known);
  const valid = (action: BoardAction) => (action.kind === 'add' ? known(action.id) : action.items.every(item => known(item.id)));
  return {
    order: keptOrder,
    // Boards saved before 0.25.0 had only additions: one undo step per item.
    undo: undoActions ? undoActions.filter(valid) : keptOrder.map(id => ({ kind: 'add', id })),
    redo: redoActions ? redoActions.filter(valid) : undoneIds.filter(known).map(id => ({ kind: 'add', id })),
  };
}

export function isBoardAction(value: unknown): value is BoardAction {
  if (!value || typeof value !== 'object') return false;
  const action = value as Partial<{ kind: string; id: unknown; items: unknown }>;
  if (action.kind === 'add') return typeof action.id === 'string';
  if (action.kind === 'erase') {
    return Array.isArray(action.items) && action.items.every(item =>
      !!item && typeof item === 'object'
      && typeof (item as ErasedItem).id === 'string'
      && Number.isInteger((item as ErasedItem).index) && (item as ErasedItem).index >= 0);
  }
  return false;
}

function droppedIds(before: BoardHistory, after: BoardHistory): string[] {
  const stillUsed = referencedIds(after);
  return [...referencedIds(before)].filter(id => !stillUsed.has(id));
}
