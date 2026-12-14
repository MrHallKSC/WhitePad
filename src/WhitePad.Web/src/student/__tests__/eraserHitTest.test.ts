import { describe, expect, it } from 'vitest';
import type { Shape, StrokePoint } from '../../shared/types/messages';
import { segmentDistance, shapeTouched, strokeTouched } from '../eraserHitTest';

const size = { width: 1000, height: 500 };
// Board pixels to the fractions points are kept in.
const p = (x: number, y: number): StrokePoint => ({ x: x / size.width, y: y / size.height, pressure: 0.5 });

function shape(type: Shape['type'], a: StrokePoint, b: StrokePoint, lineWidth = 4): Shape {
  return {
    shapeId: 's', studentId: 'x', type, points: [a, b], color: '#000', lineWidth,
    backgroundType: 'none', paperColor: 'white', isComplete: true,
  };
}

describe('eraserHitTest', () => {
  it('measures the gap between two segments', () => {
    expect(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(0);
    expect(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 })).toBe(5);
  });

  it('a sweep across a line catches it even between its points', () => {
    const line = [p(100, 100), p(400, 100)];
    // Crosses at x = 250, far from either end point.
    expect(strokeTouched(line, 4, p(250, 50), p(250, 150), size)).toBe(true);
    expect(strokeTouched(line, 4, p(250, 50), p(250, 80), size)).toBe(false);
  });

  it('reaches a little way past the tip and the line width', () => {
    const line = [p(100, 100), p(400, 100)];
    // Reach 8 + half of 4 × 1.4 = 10.8 px.
    expect(strokeTouched(line, 4, p(250, 110), p(250, 110), size)).toBe(true);
    expect(strokeTouched(line, 4, p(250, 112), p(250, 112), size)).toBe(false);
  });

  it('works in board pixels, not fractions, on a wide board', () => {
    const line = [p(0, 100), p(1000, 100)];
    // 0.04 of the height is 20 px away: out of reach.
    expect(strokeTouched(line, 4, p(500, 120), p(500, 120), size)).toBe(false);
  });

  it('catches a dot', () => {
    expect(strokeTouched([p(300, 300)], 4, p(305, 305), p(305, 305), size)).toBe(true);
  });

  it('touches a rectangle only on its edges', () => {
    const rect = shape('rectangle', p(100, 100), p(300, 300));
    expect(shapeTouched(rect, p(200, 200), p(210, 210), size)).toBe(false);
    expect(shapeTouched(rect, p(295, 200), p(305, 200), size)).toBe(true);
  });

  it('touches a circle only on its line', () => {
    const circle = shape('circle', p(500, 250), p(600, 250)); // radius 100 px
    expect(shapeTouched(circle, p(500, 250), p(520, 250), size)).toBe(false);
    expect(shapeTouched(circle, p(500, 140), p(500, 160), size)).toBe(true);
    expect(shapeTouched(circle, p(500, 250), p(500, 400), size)).toBe(true);
  });

  it('touches an arrow by its head and axes by either line', () => {
    const arrow = shape('arrow', p(100, 100), p(300, 100));
    // The head's lines run back from the tip at 30°, 16 px long for width 4.
    expect(shapeTouched(arrow, p(290, 115), p(290, 115), size)).toBe(true);
    const axes = shape('axesCross', p(500, 250), p(600, 150));
    expect(shapeTouched(axes, p(500, 340), p(500, 340), size)).toBe(true);
    expect(shapeTouched(axes, p(560, 200), p(560, 200), size)).toBe(false);
  });
});
