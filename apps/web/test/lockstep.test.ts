import { describe, expect, it } from 'vitest';
import { Material, advanceTick, createWorld, hashCells, type Brush } from '@grainfall/sim';
import { CpuBackend } from '../src/gpu/cpuBackend';
import { Lockstep } from '../src/game/lockstep';

const SIZE = 32;
const SEED = 99;

function setup(hashInterval = 0, now?: () => number) {
  const backend = new CpuBackend(SIZE, SIZE, SEED, false);
  const hashes: Array<[number, number]> = [];
  const gaps: Array<[number, number]> = [];
  const lockstep = new Lockstep({
    backend,
    hashInterval,
    onHash: (tick, hash) => hashes.push([tick, hash]),
    onGap: (expected, received) => gaps.push([expected, received]),
    now,
  });
  return { backend, lockstep, hashes, gaps };
}

const drop = (x: number): Brush[] => [{ material: Material.Sand, radius: 3, x, y: 4 }];

describe('Lockstep', () => {
  it('replays ticks in order and matches the reference simulation', async () => {
    const { backend, lockstep } = setup();
    const reference = createWorld(SIZE, SIZE, SEED);
    for (let n = 0; n < 40; n++) {
      const brushes = n % 10 === 0 ? drop(10 + n / 2) : [];
      lockstep.enqueue(n, brushes);
      advanceTick(reference, brushes);
    }
    expect(lockstep.pump(1000)).toBe(40);
    expect(backend.tick).toBe(40);
    expect(await backend.readCells()).toEqual(reference.cells);
  });

  it('skips ticks it has already applied', () => {
    const { backend, lockstep, gaps } = setup();
    lockstep.enqueue(0, []);
    lockstep.enqueue(0, []);
    lockstep.enqueue(1, []);
    lockstep.pump(1000);
    expect(backend.tick).toBe(2);
    expect(gaps).toEqual([]);
  });

  it('stalls on a gap, reports it, and recovers after a reset', () => {
    const { backend, lockstep, gaps } = setup();
    lockstep.enqueue(0, []);
    lockstep.enqueue(2, []);
    lockstep.pump(1000);
    expect(gaps).toEqual([[1, 2]]);
    expect(lockstep.isStalled).toBe(true);
    expect(lockstep.pump(1000)).toBe(0);

    lockstep.reset(new Uint8Array(SIZE * SIZE), 2, SEED);
    expect(lockstep.isStalled).toBe(false);
    lockstep.enqueue(2, []);
    expect(lockstep.pump(1000)).toBe(1);
    expect(backend.tick).toBe(3);
  });

  it('discards queued ticks that a snapshot already contains', () => {
    const { backend, lockstep } = setup();
    for (let n = 0; n < 5; n++) lockstep.enqueue(n, []);
    lockstep.reset(new Uint8Array(SIZE * SIZE), 3, SEED);
    expect(lockstep.pump(1000)).toBe(2);
    expect(backend.tick).toBe(5);
  });

  it('reports the hash of the state at each interval, before later ticks change it', async () => {
    const { lockstep, hashes } = setup(5);
    const reference = createWorld(SIZE, SIZE, SEED);
    const expected: Array<[number, number]> = [];
    for (let n = 0; n < 12; n++) {
      const brushes = n === 0 ? drop(16) : [];
      lockstep.enqueue(n, brushes);
      advanceTick(reference, brushes);
      if (reference.tick % 5 === 0) expected.push([reference.tick, hashCells(reference.cells)]);
    }
    lockstep.pump(1000);
    await Promise.resolve();
    expect(hashes).toEqual(expected);
    expect(hashes.map(([tick]) => tick)).toEqual([5, 10]);
  });

  it('drops a pending hash report when a resync replaces the world', async () => {
    const { lockstep, hashes } = setup(2);
    lockstep.enqueue(0, drop(8));
    lockstep.enqueue(1, []);
    lockstep.pump(1000);
    lockstep.reset(new Uint8Array(SIZE * SIZE), 50, SEED);
    await Promise.resolve();
    expect(hashes).toEqual([]);
  });

  it('applies at least one tick per pump, then stops once the time budget is spent', () => {
    let clock = 0;
    const { backend, lockstep } = setup(0, () => (clock += 4));
    for (let n = 0; n < 10; n++) lockstep.enqueue(n, []);
    const applied = lockstep.pump(10);
    expect(applied).toBeGreaterThanOrEqual(1);
    expect(applied).toBeLessThan(10);
    expect(lockstep.backlog).toBe(10 - applied);

    while (lockstep.backlog > 0) lockstep.pump(10);
    expect(backend.tick).toBe(10);
  });
});
