import type { Brush } from '@grainfall/sim';
import type { SimBackend } from '../gpu/backend';

interface QueuedTick {
  n: number;
  brushes: readonly Brush[];
}

export interface LockstepOptions {
  backend: SimBackend;
  /** Report the state hash whenever the completed tick count is a multiple of this. 0 disables reporting. */
  hashInterval: number;
  onHash(tick: number, hash: number): void;
  /** A tick arrived out of order, which an ordered transport should never do. Replay stops until reset(). */
  onGap(expected: number, received: number): void;
  now?: () => number;
}

/**
 * Feeds an ordered stream of ticks into a simulation backend. Where the ticks
 * come from (a WebSocket, or a local clock in solo mode) is not its business.
 */
export class Lockstep {
  private queue: QueuedTick[] = [];
  private head = 0;
  private epoch = 0;
  private stalled = false;
  private readonly now: () => number;

  constructor(private readonly options: LockstepOptions) {
    this.now = options.now ?? (() => performance.now());
  }

  get tick(): number {
    return this.options.backend.tick;
  }

  get backlog(): number {
    return this.queue.length - this.head;
  }

  get isStalled(): boolean {
    return this.stalled;
  }

  setHashInterval(interval: number): void {
    this.options.hashInterval = interval;
  }

  /** Replace the world (welcome or resync). Ticks the snapshot already contains are discarded. */
  reset(cells: Uint8Array, tick: number, seed: number): void {
    this.options.backend.load(cells, tick, seed);
    this.epoch += 1;
    this.stalled = false;
    this.queue = this.queue.slice(this.head).filter((queued) => queued.n >= tick);
    this.head = 0;
  }

  /** Forget every queued tick, e.g. when switching between solo and online play. */
  clearQueue(): void {
    this.epoch += 1;
    this.stalled = false;
    this.queue = [];
    this.head = 0;
  }

  enqueue(n: number, brushes: readonly Brush[]): void {
    this.queue.push({ n, brushes });
  }

  /**
   * Apply queued ticks, always at least one if available, then keep going until
   * the time budget is spent. This is what lets a tab that was in the background
   * catch up without freezing the page.
   */
  pump(budgetMs = 10): number {
    if (this.stalled) return 0;
    const { backend } = this.options;
    const start = this.now();
    let applied = 0;

    while (this.head < this.queue.length) {
      const next = this.queue[this.head]!;
      if (next.n < backend.tick) {
        this.head += 1;
        continue;
      }
      if (next.n > backend.tick) {
        this.stalled = true;
        this.options.onGap(backend.tick, next.n);
        break;
      }

      this.head += 1;
      backend.advance(next.brushes);
      applied += 1;
      const { hashInterval } = this.options;
      if (hashInterval > 0 && backend.tick % hashInterval === 0) this.reportHash();
      if (this.now() - start >= budgetMs) break;
    }

    if (this.head === this.queue.length) {
      this.queue = [];
      this.head = 0;
    } else if (this.head > 1024) {
      this.queue = this.queue.slice(this.head);
      this.head = 0;
    }
    return applied;
  }

  // hash() observes the state at the moment of the call, so it must be requested
  // before the next tick is applied. The epoch drops results that a resync outdated.
  private reportHash(): void {
    const { backend } = this.options;
    const tick = backend.tick;
    const epoch = this.epoch;
    backend.hash().then(
      (hash) => {
        if (epoch === this.epoch) this.options.onHash(tick, hash);
      },
      () => {
        // All readback slots were busy; skipping one report is harmless.
      },
    );
  }
}
