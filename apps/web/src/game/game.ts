import { Material, type Brush } from '@grainfall/sim';
import {
  HASH_INTERVAL_TICKS,
  TICK_RATE_HZ,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type CursorInfo,
  type PlayerInfo,
} from '@grainfall/protocol';
import { createBackend } from '../gpu/createBackend';
import type { BackendKind, SimBackend } from '../gpu/backend';
import { OnlineClient, type ConnectionState } from '../net/onlineClient';
import { Lockstep } from './lockstep';
import { strokePoints, type Point } from './stroke';

export type Mode = 'solo' | 'online';
export type Connection = 'idle' | ConnectionState;

export interface GameState {
  backendKind: BackendKind;
  mode: Mode;
  connection: Connection;
  /** Why the last connection ended, if it did. */
  notice: string | null;
  tick: number;
  /** The most recent state hash this client computed; the server compares these. */
  hash: { tick: number; value: number } | null;
  resyncs: number;
  you: number | null;
  room: string | null;
  players: PlayerInfo[];
  cursors: CursorInfo[];
}

export interface ConnectOptions {
  url: string;
  room: string;
  name: string;
}

export interface Brushing {
  material: number;
  radius: number;
}

const MAX_SOLO_CATCHUP_TICKS = 5;
const MAX_PENDING_POINTS = 96;
const POINTS_PER_FRAME_ONLINE = 12;
const CURSOR_INTERVAL_MS = 50;
const STATE_PUBLISH_INTERVAL_MS = 200;

export class Game {
  private state: GameState;
  private readonly listeners = new Set<() => void>();
  private readonly lockstep: Lockstep;
  private online: OnlineClient | null = null;

  private frameId = 0;
  private lastPublish = 0;
  private resizeObserver: ResizeObserver | null = null;

  private soloNext = 0;
  private soloLast: number | null = null;
  private soloAccumulator = 0;
  private soloBrushes: Brush[] = [];

  private brush: Brushing = { material: Material.Sand, radius: 4 };
  private drawing = false;
  private lastPoint: Point | null = null;
  private freshPoint = false;
  private pending: Point[] = [];
  private cursorPoint: Point | null = null;
  private cursorDirty = false;
  private lastCursorSent = 0;

  private constructor(private readonly backend: SimBackend) {
    this.state = {
      backendKind: backend.kind,
      mode: 'solo',
      connection: 'idle',
      notice: null,
      tick: 0,
      hash: null,
      resyncs: 0,
      you: null,
      room: null,
      players: [],
      cursors: [],
    };
    this.lockstep = new Lockstep({
      backend,
      hashInterval: HASH_INTERVAL_TICKS,
      onHash: (tick, value) => {
        if (this.state.mode === 'online') this.online?.sendHash(tick, value);
        this.setState({ hash: { tick, value } });
      },
      onGap: () => this.online?.fail('The tick stream skipped ahead, so this client stopped. Reconnect to resync.'),
    });
    this.loadEmptyWorld();
  }

  static async create(preferred?: 'webgpu' | 'cpu'): Promise<Game> {
    return new Game(await createBackend({ width: WORLD_WIDTH, height: WORLD_HEIGHT, preferred }));
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): GameState => this.state;

  /** Put the world canvas inside `stage` and keep its resolution matched to its on-screen size. */
  attach(stage: HTMLElement): () => void {
    const canvas = this.backend.canvas;
    if (canvas) {
      canvas.classList.add('world-canvas');
      stage.prepend(canvas);
    }
    this.resizeObserver = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const scale = window.devicePixelRatio || 1;
      this.backend.setPixelSize(entry.contentRect.width * scale, entry.contentRect.height * scale);
    });
    this.resizeObserver.observe(stage);
    return () => {
      this.resizeObserver?.disconnect();
      canvas?.remove();
    };
  }

  start(): void {
    if (this.frameId === 0) this.frameId = requestAnimationFrame(this.frame);
  }

  destroy(): void {
    cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.online?.close();
    this.online = null;
    this.listeners.clear();
    this.backend.destroy();
  }

  setBrush(brush: Brushing): void {
    this.brush = brush;
  }

  playSolo(): void {
    this.online?.close();
    this.online = null;
    this.loadEmptyWorld();
    this.setState({
      mode: 'solo',
      connection: 'idle',
      notice: null,
      hash: null,
      resyncs: 0,
      you: null,
      room: null,
      players: [],
      cursors: [],
    });
  }

  /** Clear the sandbox. Only meaningful in solo play, where the world is yours alone. */
  resetSolo(): void {
    if (this.state.mode === 'solo') this.loadEmptyWorld();
  }

  connect(options: ConnectOptions): void {
    this.online?.close();
    this.lockstep.clearQueue();
    this.soloBrushes = [];
    this.pending = [];

    const online = new OnlineClient({
      ...options,
      lockstep: this.lockstep,
      events: {
        onState: (connection, notice) => {
          if (this.online === online) this.setState({ connection, notice });
        },
        onWelcome: ({ you, room, players }) => {
          if (this.online === online) this.setState({ you, room, players, tick: this.backend.tick });
        },
        onPlayers: (players) => {
          if (this.online === online) this.setState({ players });
        },
        onCursors: (cursors) => {
          if (this.online === online) this.setState({ cursors });
        },
        onResync: () => {
          if (this.online === online) this.setState({ resyncs: this.state.resyncs + 1 });
        },
      },
    });
    this.online = online;
    this.setState({
      mode: 'online',
      connection: 'connecting',
      notice: null,
      hash: null,
      resyncs: 0,
      you: null,
      room: options.room,
      players: [],
      cursors: [],
    });
    online.connect();
  }

  pointerDown(point: Point): void {
    this.drawing = true;
    this.lastPoint = null;
    this.stamp(point);
    this.moveCursor(point);
  }

  pointerMove(point: Point): void {
    if (this.drawing) this.stamp(point);
    this.moveCursor(point);
  }

  pointerUp(): void {
    this.drawing = false;
    this.lastPoint = null;
  }

  private loadEmptyWorld(): void {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
    this.lockstep.clearQueue();
    this.lockstep.reset(new Uint8Array(WORLD_WIDTH * WORLD_HEIGHT), 0, seed);
    this.lockstep.setHashInterval(HASH_INTERVAL_TICKS);
    this.soloNext = 0;
    this.soloLast = null;
    this.soloAccumulator = 0;
    this.soloBrushes = [];
  }

  private setState(patch: Partial<GameState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private stamp(point: Point): void {
    this.pending.push(...strokePoints(this.lastPoint, point, this.brush.radius));
    if (this.pending.length > MAX_PENDING_POINTS) this.pending.splice(0, this.pending.length - MAX_PENDING_POINTS);
    this.lastPoint = point;
    this.freshPoint = true;
  }

  private moveCursor(point: Point): void {
    this.cursorPoint = point;
    this.cursorDirty = true;
  }

  private readonly frame = (time: number): void => {
    this.frameId = requestAnimationFrame(this.frame);

    // Holding still keeps pouring material (sand and water) from the same spot.
    const pours = this.brush.material === Material.Sand || this.brush.material === Material.Water;
    if (this.drawing && !this.freshPoint && this.lastPoint && pours) this.pending.push(this.lastPoint);
    this.freshPoint = false;

    if (this.state.mode === 'solo') {
      this.runSoloClock(time);
    } else {
      this.sendOnline(time);
    }

    this.lockstep.pump();
    this.backend.render();

    if (time - this.lastPublish >= STATE_PUBLISH_INTERVAL_MS) {
      this.lastPublish = time;
      if (this.state.tick !== this.backend.tick) this.setState({ tick: this.backend.tick });
    }
  };

  private runSoloClock(time: number): void {
    const { material, radius } = this.brush;
    for (const [x, y] of this.pending.splice(0)) this.soloBrushes.push({ material, radius, x, y });

    if (this.soloLast === null) this.soloLast = time;
    this.soloAccumulator += time - this.soloLast;
    this.soloLast = time;

    const interval = 1000 / TICK_RATE_HZ;
    const due = Math.floor(this.soloAccumulator / interval);
    this.soloAccumulator -= due * interval;
    // After a suspended tab, don't fast-forward through the missed time.
    for (let i = 0; i < Math.min(due, MAX_SOLO_CATCHUP_TICKS); i++) {
      this.lockstep.enqueue(this.soloNext++, this.soloBrushes);
      this.soloBrushes = [];
    }
  }

  private sendOnline(time: number): void {
    const online = this.online;
    if (!online || this.state.connection !== 'online') {
      this.pending = [];
      return;
    }
    if (this.pending.length > 0) {
      const points = this.pending.splice(0, POINTS_PER_FRAME_ONLINE);
      online.sendPaint(this.brush.material, this.brush.radius, points);
    }
    if (this.cursorDirty && this.cursorPoint && time - this.lastCursorSent >= CURSOR_INTERVAL_MS) {
      this.cursorDirty = false;
      this.lastCursorSent = time;
      online.sendCursor(this.cursorPoint, this.brush.material, this.brush.radius);
    }
  }
}
