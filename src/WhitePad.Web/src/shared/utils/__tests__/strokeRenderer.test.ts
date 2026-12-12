import { describe, expect, it } from 'vitest';
import {
  drawableSegmentEnd,
  pressureWidthFactor,
  renderStroke,
  strokeSegments,
} from '../strokeRenderer';
import { StrokePoint } from '../../types/messages';

type Call = { name: string; args: unknown[] };

function createMockContext() {
  const calls: Call[] = [];
  const record = (name: string) => (...args: unknown[]) => { calls.push({ name, args }); };
  const ctx = {
    save: record('save'),
    restore: record('restore'),
    beginPath: record('beginPath'),
    moveTo: record('moveTo'),
    quadraticCurveTo: record('quadraticCurveTo'),
    arc: record('arc'),
    fill: record('fill'),
    stroke: () => calls.push({ name: 'stroke', args: [ctx.lineWidth, ctx.strokeStyle, ctx.globalCompositeOperation] }),
    lineWidth: 1,
    strokeStyle: '',
    fillStyle: '',
    globalCompositeOperation: 'source-over',
    lineCap: 'butt',
    lineJoin: 'miter',
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const p = (x: number, y: number, pressure = 0.5): StrokePoint => ({ x, y, pressure });
const pen = { color: '#112233', lineWidth: 4, isEraser: false };

describe('pressureWidthFactor', () => {
  it('maps default pressure to 1 and clamps the range', () => {
    expect(pressureWidthFactor(0.5)).toBeCloseTo(1);
    expect(pressureWidthFactor(0)).toBeCloseTo(0.6);
    expect(pressureWidthFactor(1)).toBeCloseTo(1.4);
    expect(pressureWidthFactor(7)).toBeCloseTo(1.4);
    expect(pressureWidthFactor(undefined)).toBeCloseTo(1);
    expect(pressureWidthFactor(Number.NaN)).toBeCloseTo(1);
  });
});

describe('strokeSegments', () => {
  it('runs through midpoints and starts and ends on the real end points', () => {
    const segments = strokeSegments([p(0, 0), p(0.2, 0), p(0.2, 0.2)]);

    expect(segments).toHaveLength(3);
    expect(segments[0]).toMatchObject({ start: { x: 0, y: 0 }, control: { x: 0, y: 0 }, end: { x: 0.1, y: 0 } });
    expect(segments[1]).toMatchObject({ start: { x: 0.1, y: 0 }, control: { x: 0.2, y: 0 }, end: { x: 0.2, y: 0.1 } });
    expect(segments[2]).toMatchObject({ start: { x: 0.2, y: 0.1 }, control: { x: 0.2, y: 0.2 }, end: { x: 0.2, y: 0.2 } });
  });

  it('smooths pressure with neighbouring points', () => {
    const [, middle] = strokeSegments([p(0, 0, 0), p(0.5, 0, 1), p(1, 0, 0)]);
    // (0 + 2*1 + 0) / 4 = 0.5 → factor 1
    expect(middle.widthFactor).toBeCloseTo(1);
  });

  it('leaves out the last segment until the stroke is complete', () => {
    expect(drawableSegmentEnd(0, false)).toBe(0);
    expect(drawableSegmentEnd(1, false)).toBe(0);
    expect(drawableSegmentEnd(5, false)).toBe(4);
    expect(drawableSegmentEnd(5, true)).toBe(5);
  });
});

describe('renderStroke', () => {
  it('draws one curve per point with pressure-scaled width', () => {
    const { ctx, calls } = createMockContext();

    const next = renderStroke(ctx, [p(0, 0, 0.5), p(0.5, 0.5, 1), p(1, 1, 1)], pen, 100, 200);

    expect(next).toBe(3);
    expect(calls.filter(c => c.name === 'quadraticCurveTo')).toHaveLength(3);
    expect(calls.find(c => c.name === 'quadraticCurveTo')?.args).toEqual([0, 0, 25, 50]);
    const widths = calls.filter(c => c.name === 'stroke').map(c => c.args[0] as number);
    expect(widths[0]).toBeCloseTo(4 * pressureWidthFactor(0.625));
    expect(widths[2]).toBeCloseTo(4 * pressureWidthFactor(1));
  });

  it('draws a single tap as a dot', () => {
    const { ctx, calls } = createMockContext();

    renderStroke(ctx, [p(0.5, 0.5)], pen, 100, 100);

    expect(calls.find(c => c.name === 'arc')?.args).toEqual([50, 50, 2, 0, Math.PI * 2]);
    expect(calls.some(c => c.name === 'fill')).toBe(true);
  });

  it('gives the same drawing incrementally as in one go', () => {
    const points = [p(0, 0, 0.2), p(0.1, 0.3, 0.4), p(0.3, 0.2, 0.9), p(0.5, 0.6, 0.7), p(0.8, 0.4, 0.3)];
    const drawingCalls = (calls: Call[]) => calls.filter(c => !['save', 'restore'].includes(c.name));

    const full = createMockContext();
    renderStroke(full.ctx, points, pen, 300, 200);

    const live = createMockContext();
    let next = 0;
    for (let count = 1; count <= points.length; count++) {
      next = renderStroke(live.ctx, points.slice(0, count), pen, 300, 200, { fromSegment: next, isComplete: false });
    }
    renderStroke(live.ctx, points, pen, 300, 200, { fromSegment: next, isComplete: true });

    expect(drawingCalls(live.calls)).toEqual(drawingCalls(full.calls));
  });

  it('erases on the student layer and paints paper colour on teacher tiles', () => {
    const eraser = { color: '__WHITEPAD_ERASER__', lineWidth: -10, isEraser: true };

    const student = createMockContext();
    renderStroke(student.ctx, [p(0, 0), p(1, 1)], eraser, 100, 100);
    expect(student.calls.find(c => c.name === 'stroke')?.args).toEqual([10, '#000000', 'destination-out']);

    const tile = createMockContext();
    renderStroke(tile.ctx, [p(0, 0), p(1, 1)], eraser, 100, 100, { eraserMode: 'paint', paperColor: '#F3E7C9', lineWidthScale: 0.4 });
    expect(tile.calls.find(c => c.name === 'stroke')?.args).toEqual([4, '#F3E7C9', 'source-over']);
  });
});
