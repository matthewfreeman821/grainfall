import type { Brush } from '@grainfall/sim';

export type BackendKind = 'webgpu' | 'cpu';

/**
 * A simulation backend replays protocol ticks. Both implementations must produce
 * identical cells and hashes; the GPU one is just faster and prettier.
 */
export interface SimBackend {
  readonly kind: BackendKind;
  /** Null for headless backends (tests). */
  readonly canvas: HTMLCanvasElement | null;
  readonly width: number;
  readonly height: number;
  /** Protocol ticks completed. */
  readonly tick: number;
  load(cells: Uint8Array, tick: number, seed: number): void;
  advance(brushes: readonly Brush[]): void;
  /** Hash of the state as of the moment of the call (see packages/sim hashCells). */
  hash(): Promise<number>;
  readCells(): Promise<Uint8Array>;
  setPixelSize(width: number, height: number): void;
  render(): void;
  destroy(): void;
}
