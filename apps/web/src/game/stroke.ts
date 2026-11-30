export type Point = readonly [x: number, y: number];

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Map a pointer position over the canvas to a grid cell, clamped to the world. */
export function toGrid(clientX: number, clientY: number, rect: Rect, gridWidth: number, gridHeight: number): Point | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = Math.floor(((clientX - rect.left) / rect.width) * gridWidth);
  const y = Math.floor(((clientY - rect.top) / rect.height) * gridHeight);
  return [Math.min(gridWidth - 1, Math.max(0, x)), Math.min(gridHeight - 1, Math.max(0, y))];
}

/**
 * Points to stamp along a drag from `from` to `to`, spaced so consecutive
 * brushes overlap. `from` is excluded because it was already painted.
 */
export function strokePoints(from: Point | null, to: Point, radius: number): Point[] {
  if (!from) return [to];
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const distance = Math.hypot(dx, dy);
  if (distance === 0) return [to];
  const spacing = Math.max(1, Math.floor(radius / 2));
  const steps = Math.ceil(distance / spacing);
  const points: Point[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    points.push([Math.round(from[0] + dx * t), Math.round(from[1] + dy * t)]);
  }
  return points;
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}
