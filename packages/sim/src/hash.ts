import { mix32 } from './rng';

/**
 * Order-independent world fingerprint: the wrapping u32 sum of a per-cell hash
 * over non-empty cells. Addition commutes, so a GPU can compute it with atomics.
 */
export function hashCells(cells: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < cells.length; i++) {
    const m = cells[i]!;
    if (m !== 0) sum = (sum + mix32((i << 2) | m)) >>> 0;
  }
  return sum;
}
