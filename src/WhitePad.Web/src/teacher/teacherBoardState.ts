import {
  BackgroundType, BoardCleared, InputMode, PaperColor, Shape, ShapeDrawn, StrokeBatch, StrokeUndone,
} from '../shared/types/messages';
import { isBoardAspect } from '../shared/boardShape';

export type TeacherBoardState = {
  strokes: Record<string, StrokeBatch>;
  shapes: Record<string, Shape>;
  drawOrder: string[];
  backgroundType: BackgroundType;
  paperColor: PaperColor;
  /** The student's typed answer (type mode). */
  text: string;
  /** Which the student is doing: the tile shows the drawing or the typed answer. */
  inputMode: InputMode;
  /** The board's shape (width / height) as the student's device reported it;
   * missing for older iPad apps (drawn 4:3). shared/boardShape.ts */
  aspect?: number;
  /** Incremented on destructive or non-tail changes (undo, clear, out-of-order stroke edit)
   * so BoardCanvas knows when it must do a full redraw instead of an incremental draw. */
  resetVersion?: number;
  /** Running count of stored stroke points on this board (enforces MAX_BOARD_POINTS). */
  totalPoints?: number;
};

/** Generous per-board caps to prevent browser memory exhaustion from a spamming client
 * while giving 240Hz Apple Pencil handwriting plenty of headroom for long worked answers. */
export const MAX_BOARD_POINTS = 200_000;
export const MAX_BOARD_ITEMS = 2_000;

export type TeacherBoardStates = Record<string, TeacherBoardState>;

export const EMPTY_TEACHER_BOARD: TeacherBoardState = {
  strokes: {},
  shapes: {},
  drawOrder: [],
  backgroundType: 'none',
  paperColor: 'white',
  text: '',
  inputMode: 'draw',
};

export const ERASER_COLOR_SENTINEL = '__WHITEPAD_ERASER__';
export const ERASER_STROKE_MARKER = '-eraser-';

export function isEraserBatch(batch: StrokeBatch) {
  const runtimeBatch = batch as StrokeBatch & { IsEraser?: boolean; iseraser?: boolean };
  return (
    batch.isEraser === true ||
    runtimeBatch.IsEraser === true ||
    runtimeBatch.iseraser === true ||
    batch.color === ERASER_COLOR_SENTINEL ||
    batch.strokeId.toLowerCase().includes(ERASER_STROKE_MARKER) ||
    batch.lineWidth < 0
  );
}

export function emptyTeacherBoard(): TeacherBoardState {
  return {
    strokes: {},
    shapes: {},
    drawOrder: [],
    backgroundType: 'none',
    paperColor: 'white',
    text: '',
    inputMode: 'draw',
  };
}

export function applyStrokeBatchToBoard(board: TeacherBoardState, batch: StrokeBatch): TeacherBoardState {
  const isEraser = isEraserBatch(batch);
  const backgroundType = batch.backgroundType ?? board.backgroundType;
  const paperColor = batch.paperColor ?? board.paperColor;

  if (batch.points.length === 0) {
    const existing = Object.prototype.hasOwnProperty.call(board.strokes, batch.strokeId)
      ? board.strokes[batch.strokeId]
      : undefined;
    if (existing && batch.isComplete && !existing.isComplete) {
      const isTailEdit = board.drawOrder[board.drawOrder.length - 1] === batch.strokeId;
      return {
        ...board,
        strokes: {
          ...board.strokes,
          [batch.strokeId]: {
            ...existing,
            isComplete: true,
            backgroundType,
            paperColor,
          },
        },
        backgroundType,
        paperColor,
        resetVersion: isTailEdit ? board.resetVersion : (board.resetVersion ?? 0) + 1,
      };
    }
    return {
      ...board,
      backgroundType,
      paperColor,
    };
  }

  const existing = Object.prototype.hasOwnProperty.call(board.strokes, batch.strokeId) ? board.strokes[batch.strokeId] : undefined;
  if (!existing && board.drawOrder.length >= MAX_BOARD_ITEMS) {
    return backgroundType === board.backgroundType && paperColor === board.paperColor
      ? board
      : { ...board, backgroundType, paperColor };
  }
  const currentPoints = board.totalPoints ?? 0;
  const remainingPoints = Math.max(0, MAX_BOARD_POINTS - currentPoints);
  if (remainingPoints === 0) {
    if (existing && batch.isComplete && !existing.isComplete) {
      const isTailEdit = board.drawOrder[board.drawOrder.length - 1] === batch.strokeId;
      return {
        ...board,
        strokes: {
          ...board.strokes,
          [batch.strokeId]: {
            ...existing,
            isComplete: true,
            backgroundType,
            paperColor,
          },
        },
        backgroundType,
        paperColor,
        resetVersion: isTailEdit ? board.resetVersion : (board.resetVersion ?? 0) + 1,
      };
    }
    return backgroundType === board.backgroundType && paperColor === board.paperColor
      ? board
      : { ...board, backgroundType, paperColor };
  }
  const acceptedPoints = batch.points.length <= remainingPoints
    ? batch.points
    : batch.points.slice(0, remainingPoints);
  const isTailEdit = !existing || board.drawOrder[board.drawOrder.length - 1] === batch.strokeId;
  const nextStroke: StrokeBatch = existing
    ? {
        ...existing,
        points: [...existing.points, ...acceptedPoints],
        isComplete: batch.isComplete,
        isEraser: existing.isEraser || isEraser,
        color: batch.color === ERASER_COLOR_SENTINEL ? ERASER_COLOR_SENTINEL : existing.color,
        lineWidth: batch.lineWidth < 0 ? batch.lineWidth : existing.lineWidth,
        backgroundType,
        paperColor,
      }
    : {
        ...batch,
        points: [...acceptedPoints],
        isEraser,
        backgroundType,
        paperColor,
      };

  return {
    ...board,
    strokes: {
      ...board.strokes,
      [batch.strokeId]: nextStroke,
    },
    drawOrder: existing ? board.drawOrder : [...board.drawOrder, batch.strokeId],
    backgroundType,
    paperColor,
    resetVersion: isTailEdit ? board.resetVersion : (board.resetVersion ?? 0) + 1,
    totalPoints: currentPoints + acceptedPoints.length,
  };
}

/**
 * Applies a frame's worth of stroke batches to one student's board in a single
 * pass so multiple batches for the same stroke don't copy the point array or
 * board maps repeatedly.
 */
export function applyStrokeBatchesToBoard(board: TeacherBoardState, batches: StrokeBatch[]): TeacherBoardState {
  if (batches.length === 0) return board;
  if (batches.length === 1) return applyStrokeBatchToBoard(board, batches[0]);

  let backgroundType = board.backgroundType;
  let paperColor = board.paperColor;
  let strokes: Record<string, StrokeBatch> | null = null;
  let drawOrder: string[] | null = null;
  const clonedPoints = new Set<string>();
  let resetVersion = board.resetVersion ?? 0;
  let totalPoints = board.totalPoints ?? 0;

  for (const batch of batches) {
    const isEraser = isEraserBatch(batch);
    backgroundType = batch.backgroundType ?? backgroundType;
    paperColor = batch.paperColor ?? paperColor;
    if (batch.points.length === 0) {
      const currentStrokes = strokes ?? board.strokes;
      const existing = Object.prototype.hasOwnProperty.call(currentStrokes, batch.strokeId)
        ? currentStrokes[batch.strokeId]
        : undefined;
      if (existing && batch.isComplete && !existing.isComplete) {
        const currentOrder = drawOrder ?? board.drawOrder;
        if (currentOrder[currentOrder.length - 1] !== batch.strokeId) {
          resetVersion += 1;
        }
        if (!strokes) strokes = { ...board.strokes };
        if (clonedPoints.has(batch.strokeId)) {
          existing.isComplete = true;
          existing.backgroundType = backgroundType;
          existing.paperColor = paperColor;
        } else {
          strokes[batch.strokeId] = {
            ...existing,
            isComplete: true,
            backgroundType,
            paperColor,
          };
        }
      }
      continue;
    }

    const currentStrokes = strokes ?? board.strokes;
    const currentOrder = drawOrder ?? board.drawOrder;
    const existing = Object.prototype.hasOwnProperty.call(currentStrokes, batch.strokeId)
      ? currentStrokes[batch.strokeId]
      : undefined;

    if (!existing && currentOrder.length >= MAX_BOARD_ITEMS) continue;
    const remainingPoints = Math.max(0, MAX_BOARD_POINTS - totalPoints);
    if (remainingPoints === 0) {
      if (existing && batch.isComplete && !existing.isComplete) {
        if (currentOrder[currentOrder.length - 1] !== batch.strokeId) {
          resetVersion += 1;
        }
        if (!strokes) strokes = { ...board.strokes };
        if (clonedPoints.has(batch.strokeId)) {
          existing.isComplete = true;
          existing.backgroundType = backgroundType;
          existing.paperColor = paperColor;
        } else {
          strokes[batch.strokeId] = {
            ...existing,
            isComplete: true,
            backgroundType,
            paperColor,
          };
        }
      }
      continue;
    }
    const acceptedPoints = batch.points.length <= remainingPoints
      ? batch.points
      : batch.points.slice(0, remainingPoints);

    if (!strokes) strokes = { ...board.strokes };
    if (existing) {
      if (currentOrder[currentOrder.length - 1] !== batch.strokeId) {
        resetVersion += 1;
      }
      if (clonedPoints.has(batch.strokeId)) {
        // Already cloned in this frame: append in place to avoid O(B^2) copies.
        existing.points.push(...acceptedPoints);
        existing.isComplete = batch.isComplete;
        existing.isEraser = existing.isEraser || isEraser;
        if (batch.color === ERASER_COLOR_SENTINEL) existing.color = ERASER_COLOR_SENTINEL;
        if (batch.lineWidth < 0) existing.lineWidth = batch.lineWidth;
        existing.backgroundType = backgroundType;
        existing.paperColor = paperColor;
      } else {
        const points = existing.points.concat(acceptedPoints);
        clonedPoints.add(batch.strokeId);
        strokes[batch.strokeId] = {
          ...existing,
          points,
          isComplete: batch.isComplete,
          isEraser: existing.isEraser || isEraser,
          color: batch.color === ERASER_COLOR_SENTINEL ? ERASER_COLOR_SENTINEL : existing.color,
          lineWidth: batch.lineWidth < 0 ? batch.lineWidth : existing.lineWidth,
          backgroundType,
          paperColor,
        };
      }
    } else {
      const points = [...acceptedPoints];
      clonedPoints.add(batch.strokeId);
      strokes[batch.strokeId] = {
        ...batch,
        points,
        isEraser,
        backgroundType,
        paperColor,
      };
      if (!drawOrder) drawOrder = [...board.drawOrder];
      drawOrder.push(batch.strokeId);
    }
    totalPoints += acceptedPoints.length;
  }

  return {
    ...board,
    strokes: strokes ?? board.strokes,
    drawOrder: drawOrder ?? board.drawOrder,
    backgroundType,
    paperColor,
    resetVersion,
    totalPoints,
  };
}

export function applyShapeToBoard(board: TeacherBoardState, shapeDrawn: ShapeDrawn): TeacherBoardState {
  const existingShape = Object.prototype.hasOwnProperty.call(board.shapes, shapeDrawn.shapeId);
  if (!existingShape && board.drawOrder.length >= MAX_BOARD_ITEMS) {
    const backgroundType = shapeDrawn.backgroundType ?? board.backgroundType;
    const paperColor = shapeDrawn.paperColor ?? board.paperColor;
    return backgroundType === board.backgroundType && paperColor === board.paperColor
      ? board
      : { ...board, backgroundType, paperColor };
  }

  const shape: Shape = {
    shapeId: shapeDrawn.shapeId,
    studentId: shapeDrawn.studentId,
    type: shapeDrawn.type,
    points: [...shapeDrawn.points],
    color: shapeDrawn.color,
    lineWidth: shapeDrawn.lineWidth,
    isComplete: shapeDrawn.isComplete,
    backgroundType: shapeDrawn.backgroundType,
    paperColor: shapeDrawn.paperColor,
  };

  return {
    ...board,
    shapes: {
      ...board.shapes,
      [shape.shapeId]: shape,
    },
    drawOrder: existingShape ? board.drawOrder : [...board.drawOrder, shape.shapeId],
    backgroundType: shape.backgroundType ?? board.backgroundType,
    paperColor: shape.paperColor ?? board.paperColor,
    resetVersion: existingShape ? (board.resetVersion ?? 0) + 1 : board.resetVersion,
  };
}

export function applyUndoToBoard(board: TeacherBoardState, message: StrokeUndone): TeacherBoardState {
  const { [message.strokeId]: removedStroke, ...strokes } = board.strokes;
  const { [message.strokeId]: _removedShape, ...shapes } = board.shapes;
  const removedPoints = removedStroke ? removedStroke.points.length : 0;

  return {
    ...board,
    strokes,
    shapes,
    drawOrder: board.drawOrder.filter(id => id !== message.strokeId),
    resetVersion: (board.resetVersion ?? 0) + 1,
    totalPoints: Math.max(0, (board.totalPoints ?? 0) - removedPoints),
  };
}

/** A clear wipes the drawing and the typed answer (a student replaying their board resends both). */
export function applyClearToBoard(board: TeacherBoardState, _message: BoardCleared): TeacherBoardState {
  return {
    ...board,
    strokes: {},
    shapes: {},
    drawOrder: [],
    text: '',
    resetVersion: (board.resetVersion ?? 0) + 1,
    totalPoints: 0,
  };
}

export function applyTextToBoard(board: TeacherBoardState, text: string): TeacherBoardState {
  return board.text === text ? board : { ...board, text };
}

export function applyInputModeToBoard(board: TeacherBoardState, inputMode: string | undefined): TeacherBoardState {
  const mode: InputMode = inputMode === 'type' ? 'type' : 'draw';
  return board.inputMode === mode ? board : { ...board, inputMode: mode };
}

export function applyAspectToBoard(board: TeacherBoardState, aspect: number | null | undefined): TeacherBoardState {
  if (!isBoardAspect(aspect) || board.aspect === aspect) return board;
  return { ...board, aspect };
}

export function updateStudentBoard(
  boards: TeacherBoardStates,
  studentId: string,
  update: (board: TeacherBoardState) => TeacherBoardState
): TeacherBoardStates {
  return {
    ...boards,
    [studentId]: update(boards[studentId] ?? emptyTeacherBoard()),
  };
}
