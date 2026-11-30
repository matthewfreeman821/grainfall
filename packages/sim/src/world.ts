/** Simulation steps executed per protocol tick. */
export const STEPS_PER_TICK = 2;

export interface World {
  readonly width: number;
  readonly height: number;
  readonly seed: number;
  /** Protocol ticks completed so far. */
  tick: number;
  cells: Uint8Array;
}

export function createWorld(width: number, height: number, seed: number): World {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 4 || height < 4) {
    throw new RangeError('world dimensions must be integers >= 4');
  }
  if (width % 2 !== 0 || height % 2 !== 0) {
    throw new RangeError('world dimensions must be even (2x2 block updates)');
  }
  return { width, height, seed: seed >>> 0, tick: 0, cells: new Uint8Array(width * height) };
}

export function cloneWorld(world: World): World {
  return { ...world, cells: world.cells.slice() };
}
