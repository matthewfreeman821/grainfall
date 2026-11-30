import { advanceTick, createWorld, hashCells, mix32, type Brush, type World } from '@grainfall/sim';
import type { SimBackend } from './backend';

/** Reference-implementation fallback for browsers without WebGPU. */
export class CpuBackend implements SimBackend {
  readonly kind = 'cpu' as const;
  readonly canvas: HTMLCanvasElement | null;
  private world: World;
  private readonly context: CanvasRenderingContext2D | null;
  private readonly image: ImageData | null;

  constructor(readonly width: number, readonly height: number, seed = 0, withCanvas = true) {
    this.world = createWorld(width, height, seed);
    if (withCanvas) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      this.canvas = canvas;
      this.context = canvas.getContext('2d');
      this.image = this.context?.createImageData(width, height) ?? null;
    } else {
      this.canvas = null;
      this.context = null;
      this.image = null;
    }
  }

  get tick(): number {
    return this.world.tick;
  }

  load(cells: Uint8Array, tick: number, seed: number): void {
    if (cells.length !== this.world.cells.length) throw new RangeError('snapshot size mismatch');
    this.world = { ...this.world, seed: seed >>> 0, tick, cells: cells.slice() };
  }

  advance(brushes: readonly Brush[]): void {
    advanceTick(this.world, brushes);
  }

  hash(): Promise<number> {
    return Promise.resolve(hashCells(this.world.cells));
  }

  readCells(): Promise<Uint8Array> {
    return Promise.resolve(this.world.cells.slice());
  }

  setPixelSize(): void {
    // The canvas stays at world resolution and is scaled with CSS (pixelated).
  }

  render(): void {
    const { context, image } = this;
    if (!context || !image) return;
    const { cells, width, height } = this.world;
    const data = image.data;
    for (let y = 0; y < height; y++) {
      const sky = 0.035 + (0.04 * y) / height;
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const p = i * 4;
        const grain = (mix32(i) & 255) / 255;
        const m = cells[i]!;
        let r = sky * 255;
        let g = (sky + 0.015) * 255;
        let b = (sky + 0.065) * 255;
        if (m === 2) {
          const k = 0.82 + 0.26 * grain;
          r = 0.86 * k * 255;
          g = 0.69 * k * 255;
          b = 0.35 * k * 255;
        } else if (m === 1) {
          const k = 0.9 + 0.12 * grain;
          const surface = y > 0 && cells[i - width] === 0 ? 1 : 0;
          r = (0.12 * k + 0.18 * surface) * 255;
          g = (0.38 * k + 0.2 * surface) * 255;
          b = (0.82 * k + 0.14 * surface) * 255;
        } else if (m === 3) {
          const k = 0.85 + 0.2 * grain;
          r = 0.38 * k * 255;
          g = 0.4 * k * 255;
          b = 0.46 * k * 255;
        }
        data[p] = Math.min(255, r);
        data[p + 1] = Math.min(255, g);
        data[p + 2] = Math.min(255, b);
        data[p + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
  }

  destroy(): void {
    // Nothing to release.
  }
}
