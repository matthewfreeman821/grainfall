/**
 * Integer-only hashing. Every operation is modular u32 arithmetic, which WGSL
 * performs natively, so the CPU and GPU implementations agree bit for bit.
 */

/** lowbias32 finalizer. */
export function mix32(value: number): number {
  let x = value | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

/** Per-block random word for one simulation step. */
export function blockRandom(seed: number, step: number, bx: number, by: number): number {
  let h = mix32((seed + Math.imul(step, 0x9e3779b1)) >>> 0);
  h = mix32(h ^ Math.imul(bx, 0x85ebca6b));
  h = mix32(h ^ Math.imul(by, 0xc2b2ae35));
  return h;
}
