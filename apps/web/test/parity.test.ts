import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import {
  Material,
  advanceTick,
  createWorld,
  hashCells,
  type Brush,
  type World,
} from '@grainfall/sim';
import { GpuBackend } from '../src/gpu/gpuBackend';

const SIZE = 128;
const SEED = 0xc0ffee;

let device: GPUDevice | null = null;
// The Dawn binding crashes natively if the GPU instance or adapter is garbage collected while the device is in use.
const keepAlive: unknown[] = [];

// CI runners usually have no GPU (and the native module may not load there), so a missing adapter skips these tests.
beforeAll(async () => {
  try {
    const { create, globals } = await import('webgpu');
    Object.assign(globalThis, globals);
    const instance = create([]);
    const adapter = await instance.requestAdapter();
    device = adapter ? await adapter.requestDevice() : null;
    keepAlive.push(instance, adapter);
  } catch {
    device = null;
  }
});

afterAll(() => device?.destroy());

function scriptFor(tick: number): Brush[] {
  switch (tick) {
    case 0:
      return [
        { material: Material.Wall, radius: 5, x: 64, y: 90 },
        { material: Material.Wall, radius: 4, x: 0, y: 127 },
        { material: Material.Wall, radius: 4, x: 127, y: 0 },
      ];
    case 1:
      return [
        { material: Material.Sand, radius: 10, x: 64, y: 12 },
        { material: Material.Sand, radius: 3, x: 2, y: 2 },
      ];
    case 8:
      return [{ material: Material.Water, radius: 12, x: 30, y: 20 }];
    case 70:
      return [{ material: Material.Empty, radius: 6, x: 64, y: 90 }];
    case 90:
      return [
        { material: Material.Water, radius: 9, x: 100, y: 10 },
        { material: Material.Sand, radius: 7, x: 90, y: 10 },
      ];
    default:
      return [];
  }
}

function gpuOrSkip(ctx: TestContext): GPUDevice {
  if (device) return device;
  ctx.skip('No WebGPU adapter available');
  throw new Error('unreachable');
}

async function expectSameState(gpu: GpuBackend, cpu: World): Promise<void> {
  expect(gpu.tick).toBe(cpu.tick);
  expect(await gpu.hash()).toBe(hashCells(cpu.cells));
  expect(Array.from(await gpu.readCells())).toEqual(Array.from(cpu.cells));
}

describe('GPU simulation matches the CPU reference', () => {
  it('stays cell-for-cell identical across hundreds of ticks', async (ctx) => {
    const gpu = await GpuBackend.create({ width: SIZE, height: SIZE, seed: SEED, device: gpuOrSkip(ctx) });
    const cpu = createWorld(SIZE, SIZE, SEED);
    gpu.load(cpu.cells, 0, SEED);

    for (let t = 0; t < 260; t++) {
      const brushes = scriptFor(t);
      gpu.advance(brushes);
      advanceTick(cpu, brushes);
      if (t % 20 === 19) await expectSameState(gpu, cpu);
    }
    await expectSameState(gpu, cpu);
    expect(cpu.cells.some((m) => m === Material.Sand)).toBe(true);
    expect(cpu.cells.some((m) => m === Material.Water)).toBe(true);
    gpu.destroy();
  });

  it('resumes identically after loading a snapshot', async (ctx) => {
    const cpu = createWorld(SIZE, SIZE, SEED);
    for (let t = 0; t < 100; t++) advanceTick(cpu, scriptFor(t));

    const gpu = await GpuBackend.create({ width: SIZE, height: SIZE, seed: 1, device: gpuOrSkip(ctx) });
    gpu.load(cpu.cells, cpu.tick, SEED);
    for (let t = 100; t < 200; t++) {
      gpu.advance(scriptFor(t));
      advanceTick(cpu, scriptFor(t));
    }
    await expectSameState(gpu, cpu);
    gpu.destroy();
  });

  it('handles more brushes in one tick than fit in a single submission', async (ctx) => {
    const gpu = await GpuBackend.create({ width: SIZE, height: SIZE, seed: SEED, device: gpuOrSkip(ctx) });
    const cpu = createWorld(SIZE, SIZE, SEED);
    gpu.load(cpu.cells, 0, SEED);

    const brushes: Brush[] = Array.from({ length: 700 }, (_, i) => ({
      material: i % 7 === 0 ? Material.Empty : [Material.Sand, Material.Water, Material.Wall][i % 3]!,
      radius: 1 + (i % 5),
      x: (i * 37) % SIZE,
      y: (i * 53) % SIZE,
    }));
    gpu.advance(brushes);
    advanceTick(cpu, brushes);
    for (let t = 0; t < 30; t++) {
      gpu.advance([]);
      advanceTick(cpu, []);
    }
    await expectSameState(gpu, cpu);
    gpu.destroy();
  });

  it('reports hashes that match even while many ticks are queued', async (ctx) => {
    const gpu = await GpuBackend.create({ width: SIZE, height: SIZE, seed: SEED, device: gpuOrSkip(ctx) });
    const cpu = createWorld(SIZE, SIZE, SEED);
    gpu.load(cpu.cells, 0, SEED);

    const pending: Array<{ tick: number; expected: number; actual: Promise<number> }> = [];
    for (let t = 0; t < 120; t++) {
      const brushes = scriptFor(t);
      gpu.advance(brushes);
      advanceTick(cpu, brushes);
      if (cpu.tick % 30 === 0) {
        pending.push({ tick: cpu.tick, expected: hashCells(cpu.cells), actual: gpu.hash() });
      }
    }
    for (const { expected, actual } of pending) expect(await actual).toBe(expected);
    expect(pending).toHaveLength(4);
    gpu.destroy();
  });
});
