import { describe, expect, it } from 'vitest';
import { chunk, strokePoints, toGrid } from '../src/game/stroke';

const rect = { left: 100, top: 50, width: 512, height: 512 };

describe('toGrid', () => {
  it('maps pointer positions to cells', () => {
    expect(toGrid(100, 50, rect, 256, 256)).toEqual([0, 0]);
    expect(toGrid(100 + 256, 50 + 128, rect, 256, 256)).toEqual([128, 64]);
  });

  it('clamps pointers that wander outside the canvas', () => {
    expect(toGrid(-500, -500, rect, 256, 256)).toEqual([0, 0]);
    expect(toGrid(9000, 9000, rect, 256, 256)).toEqual([255, 255]);
  });

  it('returns null for a collapsed element', () => {
    expect(toGrid(10, 10, { left: 0, top: 0, width: 0, height: 0 }, 256, 256)).toBeNull();
  });
});

describe('strokePoints', () => {
  it('starts a stroke with a single stamp', () => {
    expect(strokePoints(null, [5, 5], 4)).toEqual([[5, 5]]);
    expect(strokePoints([5, 5], [5, 5], 4)).toEqual([[5, 5]]);
  });

  it('fills the gap so consecutive stamps overlap, ending exactly on the target', () => {
    const points = strokePoints([0, 0], [20, 0], 4);
    expect(points.at(-1)).toEqual([20, 0]);
    let previous: readonly [number, number] = [0, 0];
    for (const point of points) {
      expect(Math.hypot(point[0] - previous[0], point[1] - previous[1])).toBeLessThanOrEqual(4);
      previous = point;
    }
  });

  it('does not repeat the starting point', () => {
    expect(strokePoints([0, 0], [3, 0], 1)[0]).not.toEqual([0, 0]);
  });
});

describe('chunk', () => {
  it('splits into groups of at most the given size', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
  });
});
