import type { Shape, StrokePoint } from '../shared/types/messages';

/**
 * Whole-stroke eraser: did the eraser, moving from one point to the next,
 * touch a stroke or shape? Worked out in board pixels (points are fractions
 * of the board, and a board is wider than it is tall), with the line's own
 * width and the eraser's reach added. Same geometry as the iPad app
 * (EraserHitTest.swift).
 */

export interface BoardSize {
  width: number;
  height: number;
}

interface Pt {
  x: number;
  y: number;
}

/** How far from the tip of the pen the eraser reaches, in board pixels (CSS px). */
export const ERASER_REACH = 8;

/** Line width of the "part of a stroke" eraser, in board pixels. */
export const AREA_ERASER_WIDTH = 20;

const toPixels = (p: { x: number; y: number }, size: BoardSize): Pt => ({ x: p.x * size.width, y: p.y * size.height });

function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  let t = lengthSquared === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

function segmentsCross(a1: Pt, a2: Pt, b1: Pt, b2: Pt): boolean {
  const d1 = cross(b1, b2, a1);
  const d2 = cross(b1, b2, a2);
  const d3 = cross(a1, a2, b1);
  const d4 = cross(a1, a2, b2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Shortest distance between two line segments. */
export function segmentDistance(a1: Pt, a2: Pt, b1: Pt, b2: Pt): number {
  if (segmentsCross(a1, a2, b1, b2)) return 0;
  return Math.min(
    distanceToSegment(a1, b1, b2),
    distanceToSegment(a2, b1, b2),
    distanceToSegment(b1, a1, a2),
    distanceToSegment(b2, a1, a2),
  );
}

/** A freehand stroke. Its curves stay within the lines joining its points. */
export function strokeTouched(
  points: StrokePoint[],
  lineWidth: number,
  from: { x: number; y: number },
  to: { x: number; y: number },
  size: BoardSize,
  reach = ERASER_REACH,
): boolean {
  if (points.length === 0) return false;
  // Pen pressure makes a line up to 1.4 times its set width.
  const tolerance = reach + (Math.abs(lineWidth || 2) * 1.4) / 2;
  const a = toPixels(from, size);
  const b = toPixels(to, size);

  // Quick check against the stroke's bounding box first.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of points) {
    const x = point.x * size.width;
    const y = point.y * size.height;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (Math.max(a.x, b.x) < minX - tolerance || Math.min(a.x, b.x) > maxX + tolerance
    || Math.max(a.y, b.y) < minY - tolerance || Math.min(a.y, b.y) > maxY + tolerance) {
    return false;
  }

  if (points.length === 1) return distanceToSegment(toPixels(points[0], size), a, b) <= tolerance;
  let previous = toPixels(points[0], size);
  for (let i = 1; i < points.length; i++) {
    const current = toPixels(points[i], size);
    if (segmentDistance(a, b, previous, current) <= tolerance) return true;
    previous = current;
  }
  return false;
}

/** The straight lines a shape is drawn with, in board pixels (as shapeRenderer draws them). */
export function shapeLines(shape: Shape, size: BoardSize): Array<[Pt, Pt]> {
  if (shape.points.length < 2) return [];
  const start = toPixels(shape.points[0], size);
  const end = toPixels(shape.points[1], size);
  switch (shape.type) {
    case 'line':
      return [[start, end]];
    case 'rectangle': {
      const topRight = { x: end.x, y: start.y };
      const bottomLeft = { x: start.x, y: end.y };
      return [[start, topRight], [topRight, end], [end, bottomLeft], [bottomLeft, start]];
    }
    case 'arrow': {
      const headLength = Math.max(15, (shape.lineWidth || 2) * 4);
      const angle = Math.atan2(end.y - start.y, end.x - start.x);
      const head = (turn: number) => ({
        x: end.x - headLength * Math.cos(angle + turn),
        y: end.y - headLength * Math.sin(angle + turn),
      });
      return [[start, end], [end, head(-Math.PI / 6)], [end, head(Math.PI / 6)]];
    }
    case 'axesL':
      return [[start, { x: end.x, y: start.y }], [start, { x: start.x, y: end.y }]];
    case 'axesCross': {
      const dx = Math.abs(end.x - start.x);
      const dy = Math.abs(end.y - start.y);
      return [
        [{ x: start.x - dx, y: start.y }, { x: start.x + dx, y: start.y }],
        [{ x: start.x, y: start.y - dy }, { x: start.x, y: start.y + dy }],
      ];
    }
    default:
      return [];
  }
}

export function shapeTouched(
  shape: Shape,
  from: { x: number; y: number },
  to: { x: number; y: number },
  size: BoardSize,
  reach = ERASER_REACH,
): boolean {
  if (shape.points.length < 2) return false;
  const tolerance = reach + (shape.lineWidth || 2) / 2;
  const a = toPixels(from, size);
  const b = toPixels(to, size);

  if (shape.type === 'circle') {
    // The eraser's path touches the circle's line if it comes within
    // `tolerance` of the radius: nearest point inside, farthest outside.
    const center = toPixels(shape.points[0], size);
    const edge = toPixels(shape.points[1], size);
    const radius = Math.hypot(edge.x - center.x, edge.y - center.y);
    const nearest = distanceToSegment(center, a, b);
    const farthest = Math.max(Math.hypot(a.x - center.x, a.y - center.y), Math.hypot(b.x - center.x, b.y - center.y));
    return nearest <= radius + tolerance && farthest >= radius - tolerance;
  }

  return shapeLines(shape, size).some(([p, q]) => segmentDistance(a, b, p, q) <= tolerance);
}
