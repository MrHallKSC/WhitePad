import { StrokePoint } from '../types/messages';

/**
 * Shared freehand stroke rendering for the student canvas and teacher tiles.
 *
 * A stroke is drawn as one short curve per point ("segment"): segment k runs
 * from the midpoint before point k to the midpoint after it, bending through
 * point k. Chaining midpoint curves gives a smooth line instead of the jagged
 * polyline straight `lineTo`s make. Each segment gets its own width from the
 * (lightly smoothed) pen pressure at point k.
 *
 * Segment k only depends on points k-1..k+1, so the student canvas can draw
 * segments as points arrive and the result is identical to a full redraw.
 * The same geometry is implemented in the iPad app (StrokeGeometry.swift).
 */

export interface StrokeSegment {
  start: { x: number; y: number };
  control: { x: number; y: number };
  end: { x: number; y: number };
  /** Multiplier for the stroke's base width (1 at default pressure 0.5). */
  widthFactor: number;
}

export interface StrokeStyle {
  color: string;
  lineWidth: number;
  isEraser: boolean;
}

export interface RenderStrokeOptions {
  /**
   * 'erase' clears pixels (student ink layer, background lives on another
   * canvas); 'paint' paints the eraser in the paper colour (teacher tile,
   * background on the same canvas).
   */
  eraserMode?: 'erase' | 'paint';
  paperColor?: string;
  /** Scales line widths, e.g. small tiles or device pixel ratio. */
  lineWidthScale?: number;
  /** First segment to draw (for drawing a live stroke incrementally). */
  fromSegment?: number;
  /**
   * Whether the last point is final. While a stroke is still being drawn the
   * last segment depends on the next point, so it is left out.
   */
  isComplete?: boolean;
}

/** Pressure 0..1 → width multiplier 0.6..1.4; 0.5 (mouse, finger) → 1. */
export function pressureWidthFactor(pressure: number | undefined): number {
  const p = Number.isFinite(pressure) ? Math.min(Math.max(pressure as number, 0), 1) : 0.5;
  return 0.6 + 0.8 * p;
}

const midpoint = (a: StrokePoint, b: StrokePoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Index one past the last segment that can be drawn now: all of them for a
 * complete stroke, all but the last while more points may still arrive.
 */
export function drawableSegmentEnd(pointCount: number, isComplete: boolean): number {
  if (pointCount === 0) return 0;
  return isComplete ? pointCount : pointCount - 1;
}

/** Segments `from` up to (not including) `to`, in normalised coordinates. */
export function strokeSegments(points: StrokePoint[], from = 0, to = points.length): StrokeSegment[] {
  const segments: StrokeSegment[] = [];
  const last = points.length - 1;

  for (let k = Math.max(from, 0); k < Math.min(to, points.length); k++) {
    const point = points[k];
    const previous = points[Math.max(k - 1, 0)];
    const next = points[Math.min(k + 1, last)];

    segments.push({
      start: k === 0 ? { x: point.x, y: point.y } : midpoint(previous, point),
      control: { x: point.x, y: point.y },
      end: k === last ? { x: point.x, y: point.y } : midpoint(point, next),
      widthFactor: pressureWidthFactor(
        ((previous.pressure ?? 0.5) + 2 * (point.pressure ?? 0.5) + (next.pressure ?? 0.5)) / 4
      ),
    });
  }

  return segments;
}

/**
 * Draws a stroke (or, with fromSegment, the part of it not drawn yet).
 * Returns the index of the next segment to draw.
 */
export function renderStroke(
  ctx: CanvasRenderingContext2D,
  points: StrokePoint[],
  style: StrokeStyle,
  canvasWidth: number,
  canvasHeight: number,
  options: RenderStrokeOptions = {}
): number {
  const {
    eraserMode = 'erase',
    paperColor = '#FFFFFF',
    lineWidthScale = 1,
    fromSegment = 0,
    isComplete = true,
  } = options;

  const to = drawableSegmentEnd(points.length, isComplete);
  if (fromSegment >= to) return Math.max(fromSegment, to);

  const erases = style.isEraser && eraserMode === 'erase';
  const baseWidth = Math.abs(style.lineWidth || 2) * lineWidthScale;

  ctx.save();
  ctx.globalCompositeOperation = erases ? 'destination-out' : 'source-over';
  ctx.strokeStyle = style.isEraser ? (erases ? '#000000' : paperColor) : style.color || '#000000';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.fillStyle = ctx.strokeStyle;

  const last = points.length - 1;
  const startIndex = Math.max(fromSegment, 0);
  const endIndex = Math.min(to, points.length);

  for (let k = startIndex; k < endIndex; k++) {
    const point = points[k];
    const previous = points[k > 0 ? k - 1 : 0];
    const next = points[k < last ? k + 1 : last];

    const sx = k === 0 ? point.x : (previous.x + point.x) / 2;
    const sy = k === 0 ? point.y : (previous.y + point.y) / 2;
    const ex = k === last ? point.x : (point.x + next.x) / 2;
    const ey = k === last ? point.y : (point.y + next.y) / 2;
    const width = style.isEraser
      ? baseWidth
      : baseWidth * pressureWidthFactor(
          ((previous.pressure ?? 0.5) + 2 * (point.pressure ?? 0.5) + (next.pressure ?? 0.5)) / 4
        );

    ctx.beginPath();

    if (sx === ex && sy === ey && point.x === sx && point.y === sy) {
      // A tap: browsers don't reliably draw zero-length paths, so draw the dot.
      ctx.arc(sx * canvasWidth, sy * canvasHeight, width / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    ctx.lineWidth = width;
    ctx.moveTo(sx * canvasWidth, sy * canvasHeight);
    ctx.quadraticCurveTo(
      point.x * canvasWidth,
      point.y * canvasHeight,
      ex * canvasWidth,
      ey * canvasHeight
    );
    ctx.stroke();
  }

  ctx.restore();
  return to;
}
