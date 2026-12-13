import { drawPicture } from '../shared/boardPicture';
import { BOARD_MARGIN_COLOR, boardAspectOr, fitBoard } from '../shared/boardShape';
import { paperFor } from '../shared/paper';
import { renderShape } from '../shared/utils/shapeRenderer';
import { renderStroke } from '../shared/utils/strokeRenderer';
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
      for (let x = spacing; x < width; x += spacing) {
        for (let y = spacing; y < height; y += spacing) {
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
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

// Ink is drawn here first when there is a picture, so the eraser takes ink
// off without rubbing out the picture underneath. One for the whole page.
let inkLayer: HTMLCanvasElement | null = null;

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
): void {
  ctx.clearRect(0, 0, width, height);
  const rect = fitBoard(width, height, boardAspectOr(board.aspect));
  const left = Math.round(rect.left);
  const top = Math.round(rect.top);
  const boardWidth = Math.max(1, Math.round(rect.width));
  const boardHeight = Math.max(1, Math.round(rect.height));
  if (boardWidth < width || boardHeight < height) {
    ctx.fillStyle = BOARD_MARGIN_COLOR;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.save();
  ctx.translate(left, top);
  ctx.beginPath();
  ctx.rect(0, 0, boardWidth, boardHeight);
  ctx.clip();
  renderBoardArea(ctx, board, boardWidth, boardHeight, picture);
  ctx.restore();
}

/** The board itself, filling width x height (already its shape). */
function renderBoardArea(
  ctx: CanvasRenderingContext2D,
  board: TeacherBoardState,
  width: number,
  height: number,
  picture?: BoardPictureImage,
): void {
  if (board.inputMode === 'type') {
    drawPaper(ctx, { ...board, backgroundType: 'none' }, width, height);
    drawTypedAnswer(ctx, board.text, width, height);
    return;
  }
  drawPaper(ctx, board, width, height);
  if (!picture) {
    drawInk(ctx, board, width, height, 'paint');
    return;
  }

  drawPicture(ctx, picture, width, height);
  inkLayer ??= document.createElement('canvas');
  if (inkLayer.width !== width || inkLayer.height !== height) {
    inkLayer.width = width;
    inkLayer.height = height;
  }
  const inkCtx = inkLayer.getContext('2d');
  if (!inkCtx) {
    drawInk(ctx, board, width, height, 'paint');
    return;
  }
  inkCtx.clearRect(0, 0, width, height);
  drawInk(inkCtx, board, width, height, 'erase');
  ctx.drawImage(inkLayer, 0, 0);
}

/** Strokes and shapes. The eraser either paints the paper colour (straight on
 * the paper) or takes ink away (on a layer of its own, over a picture). */
function drawInk(
  ctx: CanvasRenderingContext2D,
  board: TeacherBoardState,
  width: number,
  height: number,
  eraserMode: 'paint' | 'erase',
): void {
  const lineWidthScale = Math.max(MIN_LINE_SCALE, boardScale(width, height));

  for (const id of board.drawOrder) {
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
 */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      // A word wider than the line on its own is broken across lines.
      let rest = word;
      while (measure(rest) > maxWidth && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && measure(rest.slice(0, cut)) > maxWidth) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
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

  const maxSize = Math.max(10, Math.min(height * 0.2, width * 0.12));
  const minSize = Math.max(8, height * 0.035);
  let size = maxSize;
  let lines: string[] = [];
  for (;;) {
    ctx.font = `${Math.round(size)}px ${TEXT_FONT}`;
    lines = wrapText(text, boxWidth, s => ctx.measureText(s).width);
    if (lines.length * size * LINE_HEIGHT <= boxHeight || size <= minSize) break;
    size = Math.max(minSize, size * 0.9);
  }

  const lineHeight = size * LINE_HEIGHT;
  const fits = Math.max(1, Math.floor(boxHeight / lineHeight));
  if (lines.length > fits) {
    lines = lines.slice(0, fits);
    lines[fits - 1] = `${lines[fits - 1].replace(/\s*\S?$/, '')}…`;
  }

  ctx.fillStyle = TEXT_COLOR;
  lines.forEach((line, i) => ctx.fillText(line, pad, pad + i * lineHeight));
  ctx.restore();
}
