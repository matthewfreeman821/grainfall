import {
  parseServerMessage,
  type ClientMessage,
  type CursorInfo,
  type PlayerInfo,
} from '@grainfall/protocol';
import type { Lockstep } from '../game/lockstep';
import { chunk, type Point } from '../game/stroke';
import { sanitizeBrushes, sanitizeCursors, sanitizePlayers, validateSnapshot, validateWelcome } from './validate';

export type ConnectionState = 'connecting' | 'online' | 'closed';

export interface OnlineEvents {
  onState(state: ConnectionState, detail: string | null): void;
  onWelcome(info: { you: number; room: string; players: PlayerInfo[] }): void;
  onPlayers(players: PlayerInfo[]): void;
  onCursors(cursors: CursorInfo[]): void;
  onResync(): void;
}

export interface OnlineOptions {
  url: string;
  room: string;
  name: string;
  lockstep: Lockstep;
  events: OnlineEvents;
  /** Injected so tests can run without a browser. */
  WebSocketImpl?: typeof WebSocket;
  connectTimeoutMs?: number;
}

const POINTS_PER_PAINT_MESSAGE = 12;

const CLOSE_EXPLANATIONS: Record<string, string> = {
  'origin not allowed':
    "The server refused this page's address. Start the server with ALLOWED_ORIGINS set to this site's origin.",
  'slow consumer': 'The server dropped the connection because it could not keep up with the stream.',
  'room-full': 'That room is full. Try another room name.',
  'too-many-rooms': 'The server has too many rooms open right now. Try again later.',
  'hello-timeout': 'The server timed out waiting for this client to introduce itself.',
};

/**
 * One connection to a grainfall server: handshake, tick stream, and resyncs.
 * Everything arriving from the network is validated before it touches the simulation.
 */
export class OnlineClient {
  private socket: WebSocket | null = null;
  private welcomed = false;
  private seed = 0;
  private finished = false;
  private serverError: string | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: OnlineOptions) {}

  connect(): void {
    const Socket = this.options.WebSocketImpl ?? WebSocket;
    this.options.events.onState('connecting', null);

    let socket: WebSocket;
    try {
      socket = new Socket(this.options.url);
    } catch (error) {
      this.finish(error instanceof Error ? error.message : 'Could not open the connection.');
      return;
    }
    this.socket = socket;

    this.connectTimer = setTimeout(
      () => this.finish('The server did not answer in time. Is it running, and is the address right?'),
      this.options.connectTimeoutMs ?? 8000,
    );

    socket.addEventListener('open', () => {
      this.send({ t: 'hello', room: this.options.room, name: this.options.name });
    });
    socket.addEventListener('message', (event) => {
      if (typeof event.data === 'string') this.onMessage(event.data);
    });
    socket.addEventListener('error', () => {
      // A close event follows once the connection is established; before that it may not.
      if (!this.welcomed) this.finish('Could not connect to the server.');
    });
    socket.addEventListener('close', (event) => {
      const reason = this.serverError ?? event.reason;
      this.finish(
        CLOSE_EXPLANATIONS[reason] ?? (this.welcomed ? 'The connection to the server was lost.' : 'Could not connect to the server.'),
      );
    });
  }

  close(): void {
    this.finished = true;
    this.clearTimer();
    this.socket?.close();
    this.socket = null;
  }

  /** Stop replaying and tell the UI why. Used for fatal protocol problems too. */
  fail(detail: string): void {
    this.finish(detail);
  }

  sendPaint(material: number, radius: number, points: readonly Point[]): void {
    if (!this.isOpen) return;
    for (const group of chunk(points, POINTS_PER_PAINT_MESSAGE)) {
      this.send({ t: 'paint', m: material, r: radius, pts: group.map(([x, y]) => [x, y]) });
    }
  }

  sendCursor(point: Point, material: number, radius: number): void {
    if (!this.isOpen) return;
    this.send({ t: 'cursor', x: point[0], y: point[1], m: material, r: radius });
  }

  sendHash(tick: number, hash: number): void {
    if (!this.isOpen || !this.welcomed) return;
    this.send({ t: 'hash', tick, hash });
  }

  private get isOpen(): boolean {
    return this.socket !== null && this.socket.readyState === 1 && !this.finished;
  }

  private send(message: ClientMessage): void {
    if (this.socket && this.socket.readyState === 1) this.socket.send(JSON.stringify(message));
  }

  private onMessage(raw: string): void {
    if (this.finished) return;
    const message = parseServerMessage(raw);
    if (!message) return;
    const { lockstep, events } = this.options;

    switch (message.t) {
      case 'welcome': {
        if (this.welcomed) return;
        const result = validateWelcome(message);
        if (!result.ok) {
          this.finish(`The server sent a world this client cannot use (${result.error}).`);
          return;
        }
        const welcome = result.value;
        this.welcomed = true;
        this.seed = welcome.seed;
        this.clearTimer();
        lockstep.setHashInterval(welcome.hashInterval);
        lockstep.reset(welcome.cells, welcome.tick, welcome.seed);
        events.onWelcome({ you: welcome.you, room: welcome.room, players: welcome.players });
        events.onState('online', null);
        return;
      }
      case 'snapshot': {
        if (!this.welcomed) return;
        const result = validateSnapshot(message);
        if (!result.ok) {
          this.finish(`The server sent a corrupt snapshot (${result.error}).`);
          return;
        }
        // The seed never changes within a room, so a resync only swaps cells and tick.
        lockstep.reset(result.value.cells, result.value.tick, this.seed);
        events.onResync();
        return;
      }
      case 'tick': {
        if (!this.welcomed) return;
        if (!Number.isInteger(message.n) || message.n < 0 || message.n > 0xffffffff) return;
        lockstep.enqueue(message.n, sanitizeBrushes(message.brushes));
        return;
      }
      case 'players':
        if (this.welcomed) events.onPlayers(sanitizePlayers(message.players));
        return;
      case 'cursors':
        if (this.welcomed) events.onCursors(sanitizeCursors(message.cursors));
        return;
      case 'error':
        this.serverError = typeof message.code === 'string' ? message.code : null;
        return;
      default:
        return;
    }
  }

  private finish(detail: string): void {
    if (this.finished) return;
    this.finished = true;
    this.clearTimer();
    this.socket?.close();
    this.options.events.onState('closed', detail);
  }

  private clearTimer(): void {
    if (this.connectTimer !== null) clearTimeout(this.connectTimer);
    this.connectTimer = null;
  }
}
