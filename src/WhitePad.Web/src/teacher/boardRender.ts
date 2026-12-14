import { drawPicture } from '../shared/boardPicture';
import { BOARD_MARGIN_COLOR, boardAspectOr, fitBoard } from '../shared/boardShape';
import { paperFor } from '../shared/paper';
import { renderShape } from '../shared/utils/shapeRenderer';
import { drawableSegmentEnd, renderStroke } from '../shared/utils/strokeRenderer';
import { isEraserBatch, TeacherBoardState } from './teacherBoardState';

/**
 * Width, in CSS pixels, of a typical student canvas (an iPad in landscape).
 * Pen widths and the paper pattern are set on the student's device in its CSS
 * pixels, so scaling them by (drawn width / this) makes a board look the same
 * on a small tile, the focus view and a downloaded image.
 */
export const STUDENT_REFERENCE_WIDTH = 1100;

/** Spacing of the dots, lines and squares on the student page (CSS pixels). */
const PATTERN_SPACING = 35;

/** Thinnest a pen line is drawn, as a fraction of its width: keeps small tiles legible. */
const MIN_LINE_SCALE = 0.5;

/** Scale for pens and the paper pattern. The reference is the board's long
 * side, so a portrait board is scaled like the same iPad turned round. */
export function boardScale(widthPx: number, heightPx = 0): number {
  return Math.max(widthPx, heightPx) / STUDENT_REFERENCE_WIDTH;
}

/** Fills the paper colour and draws its pattern, as the student sees it. */
export function drawPaper(ctx: CanvasRenderingContext2D, board: TeacherBoardState, width: number, height: number): void {
  const paper = paperFor(board.paperColor);
  const scale = boardScale(width, height);
  ctx.save();
  ctx.fillStyle = paper.fill;
  ctx.fillRect(0, 0, width, height);

  if (board.backgroundType !== 'none') {
    const spacing = PATTERN_SPACING * scale;
    ctx.strokeStyle = paper.line;
    ctx.fillStyle = paper.dot;
    ctx.lineWidth = Math.max(0.5, 0.5 * scale);

    if (board.backgroundType === 'dotted') {
      const radius = Math.max(0.6, 1.5 * scale);
      ctx.beginPath();
      for (let x = spacing; x < width; x += spacing) {
        for (let y = spacing; y < height; y += spacing) {
          ctx.moveTo(x + radius, y);
          ctx.arc(x, y, radius, 0, Math.PI * 2);
        }
      }
      ctx.fill();
    } else {
      ctx.beginPath();
      for (let y = spacing; y < height; y += spacing) {
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      if (board.backgroundType === 'squares') {
        for (let x = spacing; x < width; x += spacing) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, height);
        }
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** The teacher's picture for the room, drawn behind every board's ink (shared/boardPicture.ts). */
export type BoardPictureImage = HTMLImageElement | null | undefined;

// Ink is drawn here first when there is a picture and an eraser stroke, so the
// eraser takes ink off without rubbing out the picture underneath. Grow-only
// shared layer avoids GPU backing-store reallocation across mixed tile sizes.
let inkLayer: HTMLCanvasElement | null = null;

export interface RenderBoardOptions {
  /** Use a throwaway ink layer (e.g. 2048px downloads) so the shared live layer isn't inflated. */
  isolatedInkLayer?: boolean;
  /** Draw the unfinished tip of in-progress strokes (used for static PNG snapshots). */
  completeInProgress?: boolean;
}

export interface BoardRenderCursor {
  width: number;
  height: number;
  picture: BoardPictureImage;
  inputMode: TeacherBoardState['inputMode'];
  backgroundType: TeacherBoardState['backgroundType'];
  paperColor: TeacherBoardState['paperColor'];
  aspect: number;
  resetVersion: number;
  drawOrderLength: number;
  lastItemId: string | null;
  lastStrokeSegments: number;
}

function boardHasEraser(board: TeacherBoardState): boolean {
  for (const id of board.drawOrder) {
    const batch = board.strokes[id];
    if (batch && batch.points.length > 0 && isEraserBatch(batch)) return true;
  }
  return false;
}

function fittedBoardBounds(width: number, height: number, aspect: number) {
  const rect = fitBoard(width, height, aspect);
  return {
    left: Math.round(rect.left),
    top: Math.round(rect.top),
    boardWidth: Math.max(1, Math.round(rect.width)),
    boardHeight: Math.max(1, Math.round(rect.height)),
  };
}

/** Draws a whole board (paper, the teacher's picture if any, then strokes and
 * shapes in the order drawn) in the given space in device pixels, at the
 * board's own shape, centred, with plain margins if the space is another shape.
 * A student who is typing gets their typed answer instead. */
export function renderBoard(
  ctx: CanvasRenderingContext2D,
  board: TeacherBoardState,
  width: number,
  height: number,
  picture?: BoardPictureImage,
  options: RenderBoardOptions = {},
): void {
  ctx.clearRect(0, 0, width, height);
  const { left, top, boardWidth, boardHeight } = fittedBoardBounds(width, height, boardAspectOr(board.aspect));
  if (boardWidth < width || boardHeight < height) {
    ctx.fillStyle = BOARD_MARGIN_COLOR;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.save();
  ctx.translate(left, top);
  ctx.beginPath();
  ctx.rect(0, 0, boardWidth, boardHeight);
  ctx.clip();
  renderBoardArea(ctx, board, boardWidth, boardHeight, picture, options);
  ctx.restore();
}

/**
 * Draws only new stroke segments / appended items when possible, falling back
 * to a full `renderBoard` on resize, clear, undo, background/picture/mode
 * change, or eraser strokes over a picture.
 */
export function renderBoardIncremental(
  ctx: CanvasRenderingContext2D,
  board: TeacherBoardState,
  width: number,
  height: number,
  picture: BoardPictureImage,
  prev: BoardRenderCursor | null,
): BoardRenderCursor {
  const aspect = boardAspectOr(board.aspect);
  const resetVersion = board.resetVersion ?? 0;

  const canIncrement = prev !== null
    && prev.width === width
    && prev.height === height
    && prev.picture === picture
    && prev.inputMode === 'draw'
    && board.inputMode === 'draw'
    && prev.backgroundType === board.backgroundType
    && prev.paperColor === board.paperColor
    && prev.aspect === aspect
    && prev.resetVersion === resetVersion
    && board.drawOrder.length >= prev.drawOrderLength
    && (prev.drawOrderLength === 0 || board.drawOrder[prev.drawOrderLength - 1] === prev.lastItemId);

  if (canIncrement) {
    let blockedByPictureEraser = false;
    if (picture) {
      if (prev.lastItemId) {
        const tailStroke = board.strokes[prev.lastItemId];
        if (tailStroke && isEraserBatch(tailStroke)
            && drawableSegmentEnd(
              tailStroke.points.length,
              tailStroke.isComplete !== false || board.drawOrder.length > prev.drawOrderLength,
            ) > prev.lastStrokeSegments) {
          blockedByPictureEraser = true;
        }
      }
      if (!blockedByPictureEraser) {
        for (let i = prev.drawOrderLength; i < board.drawOrder.length; i++) {
          const batch = board.strokes[board.drawOrder[i]];
          if (batch && batch.points.length > 0 && isEraserBatch(batch)) {
            blockedByPictureEraser = true;
            break;
          }
        }
      }
    }

    if (!blockedByPictureEraser) {
      const { left, top, boardWidth, boardHeight } = fittedBoardBounds(width, height, aspect);
      const lineWidthScale = Math.max(MIN_LINE_SCALE, boardScale(boardWidth, boardHeight));
      let lastStrokeSegments = prev.lastStrokeSegments;

      ctx.save();
      ctx.translate(left, top);
      ctx.beginPath();
      ctx.rect(0, 0, boardWidth, boardHeight);
      ctx.clip();

      if (prev.lastItemId) {
        const tailStroke = board.strokes[prev.lastItemId];
        if (tailStroke && tailStroke.points.length > 0) {
          // A stroke followed by another item in drawOrder is finished even if an
          // older client omitted the final isComplete=true batch.
          const tailComplete = tailStroke.isComplete !== false || board.drawOrder.length > prev.drawOrderLength;
          lastStrokeSegments = renderStroke(
            ctx,
            tailStroke.points,
            { color: tailStroke.color, lineWidth: tailStroke.lineWidth, isEraser: isEraserBatch(tailStroke) },
            boardWidth,
            boardHeight,
            {
              eraserMode: 'paint',
              paperColor: paperFor(tailStroke.paperColor ?? board.paperColor).fill,
              lineWidthScale,
              fromSegment: prev.lastStrokeSegments,
              isComplete: tailComplete,
            },
          );
        }
      }

      for (let i = prev.drawOrderLength; i < board.drawOrder.length; i++) {
        const id = board.drawOrder[i];
        const batch = board.strokes[id];
        if (batch) {
          if (batch.points.length === 0) {
            lastStrokeSegments = 0;
            continue;
          }
          const isComplete = batch.isComplete !== false || i < board.drawOrder.length - 1;
          lastStrokeSegments = renderStroke(
            ctx,
            batch.points,
            { color: batch.color, lineWidth: batch.lineWidth, isEraser: isEraserBatch(batch) },
            boardWidth,
            boardHeight,
            {
              eraserMode: 'paint',
              paperColor: paperFor(batch.paperColor ?? board.paperColor).fill,
              lineWidthScale,
              fromSegment: 0,
              isComplete,
            },
          );
          continue;
        }
        const shape = board.shapes[id];
        if (shape) renderShape(ctx, shape, boardWidth, boardHeight, { lineWidthScale });
        lastStrokeSegments = 0;
      }

      ctx.restore();

      const lastItemId = board.drawOrder.length > 0 ? board.drawOrder[board.drawOrder.length - 1] : null;
      return {
        width,
        height,
        picture,
        inputMode: board.inputMode,
        backgroundType: board.backgroundType,
        paperColor: board.paperColor,
        aspect,
        resetVersion,
        drawOrderLength: board.drawOrder.length,
        lastItemId,
        lastStrokeSegments,
      };
    }
  }

  renderBoard(ctx, board, width, height, picture, { completeInProgress: false });
  const lastItemId = board.drawOrder.length > 0 ? board.drawOrder[board.drawOrder.length - 1] : null;
  const lastStroke = lastItemId ? board.strokes[lastItemId] : undefined;
  const lastStrokeSegments = lastStroke
    ? drawableSegmentEnd(lastStroke.points.length, lastStroke.isComplete !== false)
    : 0;
  return {
    width,
    height,
    picture,
    inputMode: board.inputMode,
    backgroundType: board.backgroundType,
    paperColor: board.paperColor,
    aspect,
    resetVersion,
    drawOrderLength: board.drawOrder.length,
    lastItemId,
    lastStrokeSegments,
  };
}

/** The board itself, filling width x height (already its shape). */
function renderBoardArea(
  ctx: CanvasRenderingContext2D,
  board: TeacherBoardState,
  width: number,
  height: number,
  picture?: BoardPictureImage,
  options: RenderBoardOptions = {},
): void {
  const completeInProgress = options.completeInProgress ?? true;
  if (board.inputMode === 'type') {
    drawPaper(ctx, { ...board, backgroundType: 'none' }, width, height);
    drawTypedAnswer(ctx, board.text, width, height);
    return;
  }
  drawPaper(ctx, board, width, height);
  if (!picture) {
    drawInk(ctx, board, width, height, 'paint', completeInProgress);
    return;
  }

  drawPicture(ctx, picture, width, height);
  if (!boardHasEraser(board)) {
    // Without eraser strokes, drawing ink directly over the picture is pixel-identical.
    drawInk(ctx, board, width, height, 'paint', completeInProgress);
    return;
  }

  const layer = options.isolatedInkLayer ? document.createElement('canvas') : (inkLayer ??= document.createElement('canvas'));
  if (options.isolatedInkLayer) {
    layer.width = width;
    layer.height = height;
  } else if (layer.width < width || layer.height < height) {
    layer.width = Math.max(layer.width, width);
    layer.height = Math.max(layer.height, height);
  }
  const inkCtx = layer.getContext('2d');
  if (!inkCtx) {
    drawInk(ctx, board, width, height, 'paint', completeInProgress);
    return;
  }
  inkCtx.clearRect(0, 0, width, height);
  drawInk(inkCtx, board, width, height, 'erase', completeInProgress);
  ctx.drawImage(layer, 0, 0, width, height, 0, 0, width, height);
  if (options.isolatedInkLayer) {
    layer.width = 0;
    layer.height = 0;
  }
}

/** Strokes and shapes. The eraser either paints the paper colour (straight on
 * the paper) or takes ink away (on a layer of its own, over a picture). */
function drawInk(
  ctx: CanvasRenderingContext2D,
  board: TeacherBoardState,
  width: number,
  height: number,
  eraserMode: 'paint' | 'erase',
  completeInProgress: boolean,
): void {
  const lineWidthScale = Math.max(MIN_LINE_SCALE, boardScale(width, height));

  for (let i = 0; i < board.drawOrder.length; i++) {
    const id = board.drawOrder[i];
    const batch = board.strokes[id];
    if (batch) {
      if (batch.points.length === 0) continue;
      renderStroke(
        ctx,
        batch.points,
        { color: batch.color, lineWidth: batch.lineWidth, isEraser: isEraserBatch(batch) },
        width,
        height,
        {
          eraserMode,
          paperColor: paperFor(batch.paperColor ?? board.paperColor).fill,
          lineWidthScale,
          isComplete: completeInProgress || batch.isComplete !== false || i < board.drawOrder.length - 1,
        },
      );
      continue;
    }
    const shape = board.shapes[id];
    if (shape) renderShape(ctx, shape, width, height, { lineWidthScale });
  }
}

// The app's own font (global.css), so typed answers look as the student typed them.
const TEXT_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
const TEXT_COLOR = '#1f2933';
const LINE_HEIGHT = 1.25;

/**
 * Splits text into lines no wider than maxWidth (as measured), keeping the
 * student's line breaks and breaking words too long for a line.
 * When `maxLines` is set, stops early once more than `maxLines` lines are produced.
 */
export function wrapText(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
  maxLines?: number,
): string[] {
  const lines: string[] = [];
  const trimmed = text.replace(/(?:\r?\n)+$/, '');
  for (const paragraph of trimmed.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) {
        lines.push(line);
        if (maxLines !== undefined && lines.length > maxLines) return lines;
      }
      // A word wider than the line on its own is broken across lines via binary search.
      let rest = word;
      while (measure(rest) > maxWidth && rest.length > 1) {
        let lo = 1;
        let hi = rest.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (measure(rest.slice(0, mid)) <= maxWidth) lo = mid;
          else hi = mid - 1;
        }
        lines.push(rest.slice(0, lo));
        if (maxLines !== undefined && lines.length > maxLines) return lines;
        rest = rest.slice(lo);
      }
      line = rest;
    }
    lines.push(line);
    if (maxLines !== undefined && lines.length > maxLines) return lines;
  }
  // No empty lines at the end (a trailing newline while typing).
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * The typed answer, as large as fits: a one-word answer fills a small tile,
 * a paragraph shrinks to fit (and is cut off with … if it still doesn't).
 */
export function drawTypedAnswer(ctx: CanvasRenderingContext2D, text: string, width: number, height: number): void {
  const pad = Math.round(Math.min(width, height) * 0.06);
  const boxWidth = width - pad * 2;
  const boxHeight = height - pad * 2;
  ctx.save();
  ctx.textBaseline = 'top';

  if (!text.trim()) {
    const size = Math.max(9, Math.round(height * 0.07));
    ctx.font = `italic ${size}px ${TEXT_FONT}`;
    ctx.fillStyle = 'rgba(31, 41, 51, 0.45)';
    ctx.fillText('Typing…', pad, pad);
    ctx.restore();
    return;
  }

  const measure = (s: string) => ctx.measureText(s).width;
  const maxSize = Math.max(10, Math.min(height * 0.2, width * 0.12));
  const minSize = Math.max(8, height * 0.035);

  const trySize = (candidate: number) => {
    ctx.font = `${Math.round(candidate)}px ${TEXT_FONT}`;
    const maxFits = Math.max(1, Math.floor(boxHeight / (candidate * LINE_HEIGHT)));
    const wrapped = wrapText(text, boxWidth, measure, maxFits);
    return { lines: wrapped, fits: wrapped.length * candidate * LINE_HEIGHT <= boxHeight, maxFits };
  };

  let size = maxSize;
  let result = trySize(maxSize);
  if (!result.fits && maxSize > minSize) {
    let lo = minSize;
    let hi = maxSize;
    let bestSize = minSize;
    let bestResult = trySize(minSize);
    if (bestResult.fits) {
      for (let i = 0; i < 6 && hi - lo > 0.5; i++) {
        const mid = (lo + hi) / 2;
        const attempt = trySize(mid);
        if (attempt.fits) {
          bestSize = mid;
          bestResult = attempt;
          lo = mid;
        } else {
          hi = mid;
        }
      }
    }
    size = bestSize;
    result = bestResult;
    ctx.font = `${Math.round(size)}px ${TEXT_FONT}`;
  }

  const lineHeight = size * LINE_HEIGHT;
  const fits = result.maxFits;
  let lines = result.lines;
  if (lines.length > fits) {
    lines = lines.slice(0, fits);
    lines[fits - 1] = `${lines[fits - 1].replace(/\s*\S?$/, '')}…`;
  }

  ctx.fillStyle = TEXT_COLOR;
  lines.forEach((line, i) => ctx.fillText(line, pad, pad + i * lineHeight));
  ctx.restore();
}
