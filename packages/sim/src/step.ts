import { Material } from './materials';
import { blockRandom } from './rng';
import type { World } from './world';

const { Empty, Water, Wall } = Material;

/**
 * One Margolus-neighbourhood step: the grid is split into 2x2 blocks whose
 * origin alternates between (0,0) and (1,1) on successive steps. Every block
 * update is a permutation of its four cells, so blocks are independent (one GPU
 * thread each, no write conflicts) and material is conserved by construction.
 *
 * Block layout: a b / c d, with row y+1 below row y.
 */
export function stepWorld(world: World, stepIndex: number): void {
  const { width, height, cells, seed } = world;
  const offset = stepIndex & 1;
  const blocksX = width >> 1;
  const blocksY = height >> 1;

  for (let by = 0; by < blocksY; by++) {
    const y0 = by * 2 + offset;
    if (y0 + 1 >= height) continue;
    for (let bx = 0; bx < blocksX; bx++) {
      const x0 = bx * 2 + offset;
      if (x0 + 1 >= width) continue;

      const i = y0 * width + x0;
      let a = cells[i]!;
      let b = cells[i + 1]!;
      let c = cells[i + width]!;
      let d = cells[i + width + 1]!;
      const r = blockRandom(seed, stepIndex, bx, by);
      let t: number;

      // Fall: a denser cell swaps with a lighter one beneath it.
      if (a < Wall && c < Wall && a > c) { t = a; a = c; c = t; }
      if (b < Wall && d < Wall && b > d) { t = b; b = d; d = t; }

      // Slide diagonally when blocked straight below.
      if ((r & 1) === 0) {
        if (a < Wall && d < Wall && a > d && c >= a) { t = a; a = d; d = t; }
      } else if (b < Wall && c < Wall && b > c && d >= b) { t = b; b = c; c = t; }

      // Liquids spread sideways in a randomly chosen direction.
      if ((r & 4) !== 0) {
        if (c === Water && d === Empty) { c = Empty; d = Water; }
        if (c !== Empty && d !== Empty && a === Water && b === Empty) { a = Empty; b = Water; }
      } else {
        if (d === Water && c === Empty) { d = Empty; c = Water; }
        if (c !== Empty && d !== Empty && b === Water && a === Empty) { b = Empty; a = Water; }
      }

      cells[i] = a;
      cells[i + 1] = b;
      cells[i + width] = c;
      cells[i + width + 1] = d;
    }
  }
}
