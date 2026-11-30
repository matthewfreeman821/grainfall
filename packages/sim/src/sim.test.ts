import { describe, expect, it } from 'vitest';
import {
  Material,
  advanceTick,
  applyBrush,
  cloneWorld,
  createWorld,
  decodeCells,
  encodeCells,
  hashCells,
  type Brush,
  type World,
} from './index';

function countMaterials(world: World): number[] {
  const counts = [0, 0, 0, 0];
  for (const m of world.cells) counts[m]! += 1;
  return counts;
}

function runScript(world: World, ticks: number, script: Map<number, Brush[]>): void {
  for (let t = 0; t < ticks; t++) advanceTick(world, script.get(t) ?? []);
}

const script = new Map<number, Brush[]>([
  [0, [{ material: Material.Wall, radius: 3, x: 40, y: 50 }]],
  [1, [{ material: Material.Sand, radius: 6, x: 32, y: 10 }]],
  [10, [{ material: Material.Water, radius: 8, x: 20, y: 5 }]],
  [60, [{ material: Material.Empty, radius: 4, x: 32, y: 40 }]],
]);

describe('determinism', () => {
  it('produces identical state from identical inputs', () => {
    const a = createWorld(64, 64, 1234);
    const b = createWorld(64, 64, 1234);
    runScript(a, 300, script);
    runScript(b, 300, script);
    expect(Array.from(a.cells)).toEqual(Array.from(b.cells));
    expect(hashCells(a.cells)).toBe(hashCells(b.cells));
    expect(a.tick).toBe(300);
  });

  it('depends on the seed', () => {
    const a = createWorld(64, 64, 1);
    const b = createWorld(64, 64, 2);
    runScript(a, 200, script);
    runScript(b, 200, script);
    expect(hashCells(a.cells)).not.toBe(hashCells(b.cells));
  });

  it('resumes identically from a snapshot', () => {
    const live = createWorld(64, 64, 99);
    runScript(live, 120, script);
    const restored = createWorld(64, 64, 99);
    restored.cells = decodeCells(encodeCells(live.cells), live.cells.length);
    restored.tick = live.tick;
    for (let t = 120; t < 260; t++) {
      advanceTick(live, script.get(t) ?? []);
      advanceTick(restored, script.get(t) ?? []);
    }
    expect(hashCells(restored.cells)).toBe(hashCells(live.cells));
  });
});

describe('physics', () => {
  it('conserves every material while stepping', () => {
    const world = createWorld(64, 64, 7);
    runScript(world, 5, script);
    const before = countMaterials(world);
    for (let t = 0; t < 400; t++) advanceTick(world);
    expect(countMaterials(world)).toEqual(before);
  });

  it('drops sand to the floor', () => {
    const world = createWorld(16, 32, 3);
    applyBrush(world, { material: Material.Sand, radius: 1, x: 8, y: 2 });
    for (let t = 0; t < 40; t++) advanceTick(world);
    const heights = Array.from(world.cells).flatMap((m, i) => (m === Material.Sand ? [Math.floor(i / 16)] : []));
    expect(heights.length).toBeGreaterThan(0);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(28);
  });

  it('never moves walls', () => {
    const world = createWorld(32, 32, 5);
    applyBrush(world, { material: Material.Wall, radius: 4, x: 16, y: 20 });
    const walls = Array.from(world.cells, (m, i) => (m === Material.Wall ? i : -1)).filter((i) => i >= 0);
    applyBrush(world, { material: Material.Sand, radius: 5, x: 16, y: 5 });
    applyBrush(world, { material: Material.Water, radius: 5, x: 16, y: 10 });
    for (let t = 0; t < 200; t++) advanceTick(world);
    expect(walls.every((i) => world.cells[i] === Material.Wall)).toBe(true);
  });

  it('lets water spread along a floor', () => {
    const world = createWorld(64, 32, 11);
    applyBrush(world, { material: Material.Water, radius: 3, x: 32, y: 28 });
    const widthOf = () => {
      const xs = Array.from(world.cells, (m, i) => (m === Material.Water ? i % 64 : -1)).filter((x) => x >= 0);
      return Math.max(...xs) - Math.min(...xs) + 1;
    };
    const initial = widthOf();
    for (let t = 0; t < 300; t++) advanceTick(world);
    expect(widthOf()).toBeGreaterThan(initial * 2);
  });

  it('does not overwrite existing material when painting, but erases anything', () => {
    const world = createWorld(16, 16, 1);
    applyBrush(world, { material: Material.Wall, radius: 2, x: 8, y: 8 });
    applyBrush(world, { material: Material.Sand, radius: 4, x: 8, y: 8 });
    expect(world.cells[8 * 16 + 8]).toBe(Material.Wall);
    applyBrush(world, { material: Material.Empty, radius: 2, x: 8, y: 8 });
    expect(world.cells[8 * 16 + 8]).toBe(Material.Empty);
  });

  it('clips brushes at the world edge', () => {
    const world = createWorld(16, 16, 1);
    expect(() => applyBrush(world, { material: Material.Sand, radius: 12, x: 0, y: 0 })).not.toThrow();
    expect(() => applyBrush(world, { material: Material.Sand, radius: 12, x: 15, y: 15 })).not.toThrow();
  });
});

describe('snapshots and hashing', () => {
  it('round-trips cells through the RLE codec', () => {
    const world = createWorld(64, 64, 1);
    runScript(world, 150, script);
    const copy = cloneWorld(world);
    expect(Array.from(decodeCells(encodeCells(copy.cells), copy.cells.length))).toEqual(Array.from(world.cells));
  });

  it('compresses an empty world to a handful of bytes', () => {
    expect(encodeCells(new Uint8Array(256 * 256)).length).toBeLessThan(16);
  });

  it('rejects corrupt or mismatched snapshots', () => {
    const encoded = encodeCells(new Uint8Array(100));
    expect(() => decodeCells(encoded, 99)).toThrow();
    expect(() => decodeCells(encoded, 101)).toThrow();
    expect(() => decodeCells('AAAA', 100)).toThrow();
  });

  it('hashes by position and material', () => {
    const a = new Uint8Array(16);
    const b = new Uint8Array(16);
    a[3] = 2;
    b[4] = 2;
    expect(hashCells(a)).not.toBe(hashCells(b));
    expect(hashCells(new Uint8Array(16))).toBe(0);
  });
});
