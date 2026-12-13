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

/** Boards are shown and saved at the shape of an iPad screen. */
export const BOARD_ASPECT = 4 / 3;

/** Spacing of the dots, lines and squares on the student page (CSS pixels). */
const PATTERN_SPACING = 35;

/** Thinnest a pen line is drawn, as a fraction of its width: keeps small tiles legible. */
const MIN_LINE_SCALE = 0.5;

export function boardScale(widthPx: number): number {
  return widthPx / STUDENT_REFERENCE_WIDTH;
}

/** Fills the paper colour and draws its pattern, as the student sees it. */
export function drawPaper(ctx: CanvasRenderingContext2D, board: TeacherBoardState, width: number, height: number): void {
  const paper = paperFor(board.paperColor);
  const scale = boardScale(width);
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

/** Draws a whole board (paper, then strokes and shapes in the order drawn) at the given size in device pixels. */
export function renderBoard(ctx: CanvasRenderingContext2D, board: TeacherBoardState, width: number, height: number): void {
  ctx.clearRect(0, 0, width, height);
  drawPaper(ctx, board, width, height);
  const lineWidthScale = Math.max(MIN_LINE_SCALE, boardScale(width));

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
          eraserMode: 'paint',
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
