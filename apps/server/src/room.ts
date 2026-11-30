import { advanceTick, createWorld, encodeCells, hashCells, type Brush, type World } from '@grainfall/sim';
import type {
  BrushTuple,
  CursorInfo,
  PlayerInfo,
  ServerMessage,
  WelcomeMessage,
} from '@grainfall/protocol';

export interface Peer {
  send(message: string): void;
  close(): void;
}

export interface RoomConfig {
  id: string;
  width: number;
  height: number;
  seed: number;
  tickRateHz: number;
  hashInterval: number;
  maxPlayers: number;
  maxBrushesPerPlayerPerTick: number;
}

export interface Player extends PlayerInfo {
  peer: Peer;
  cursor: CursorInfo | null;
  brushesThisTick: number;
}

export interface RoomStats {
  id: string;
  tick: number;
  players: number;
  hashesVerified: number;
  desyncs: number;
}

const HASH_HISTORY = 16;

/**
 * A room owns the authoritative world. It never ships world state per frame: it
 * orders player inputs into tick batches that every client replays through the
 * same deterministic simulation, and it spot-checks client hashes against its
 * own world to catch divergence.
 */
export class Room {
  readonly world: World;
  private readonly players = new Map<number, Player>();
  private nextPlayerId = 1;
  private pending: BrushTuple[] = [];
  private readonly hashHistory = new Map<number, number>();
  private timer: NodeJS.Timeout | null = null;
  private cursorsDirty = false;
  private hashesVerified = 0;
  private desyncs = 0;
  emptySince: number | null = Date.now();

  constructor(private readonly config: RoomConfig) {
    this.world = createWorld(config.width, config.height, config.seed);
  }

  get playerCount(): number {
    return this.players.size;
  }

  stats(): RoomStats {
    return {
      id: this.config.id,
      tick: this.world.tick,
      players: this.players.size,
      hashesVerified: this.hashesVerified,
      desyncs: this.desyncs,
    };
  }

  join(name: string, peer: Peer): Player | null {
    if (this.players.size >= this.config.maxPlayers) return null;
    const id = this.nextPlayerId++;
    const player: Player = { id, name, hue: (id * 137) % 360, peer, cursor: null, brushesThisTick: 0 };
    this.players.set(id, player);
    this.emptySince = null;

    const welcome: WelcomeMessage = {
      t: 'welcome',
      you: id,
      room: this.config.id,
      width: this.world.width,
      height: this.world.height,
      seed: this.world.seed,
      tickRate: this.config.tickRateHz,
      hashInterval: this.config.hashInterval,
      tick: this.world.tick,
      cells: encodeCells(this.world.cells),
      players: this.playerList(),
    };
    peer.send(JSON.stringify(welcome));
    this.broadcast({ t: 'players', players: this.playerList() }, id);
    this.start();
    return player;
  }

  leave(playerId: number): void {
    if (!this.players.delete(playerId)) return;
    this.cursorsDirty = true;
    this.broadcast({ t: 'players', players: this.playerList() });
    if (this.players.size === 0) {
      this.stop();
      this.emptySince = Date.now();
    }
  }

  paint(playerId: number, material: number, radius: number, points: ReadonlyArray<readonly [number, number]>): void {
    const player = this.players.get(playerId);
    if (!player) return;
    for (const [x, y] of points) {
      if (player.brushesThisTick >= this.config.maxBrushesPerPlayerPerTick) return;
      player.brushesThisTick += 1;
      this.pending.push([material, radius, x, y]);
    }
  }

  moveCursor(playerId: number, cursor: Omit<CursorInfo, 'id'>): void {
    const player = this.players.get(playerId);
    if (!player) return;
    player.cursor = { id: playerId, ...cursor };
    this.cursorsDirty = true;
  }

  /** Compare a client-reported state hash with the server's record for that tick. */
  verifyHash(playerId: number, tick: number, hash: number): void {
    const player = this.players.get(playerId);
    const expected = this.hashHistory.get(tick);
    if (!player || expected === undefined) return;
    this.hashesVerified += 1;
    if (expected === hash) return;
    this.desyncs += 1;
    player.peer.send(
      JSON.stringify({ t: 'snapshot', reason: 'resync', tick: this.world.tick, cells: encodeCells(this.world.cells) }),
    );
  }

  /** Execute exactly one tick. Exposed so tests can drive the room without timers. */
  tick(): void {
    const n = this.world.tick;
    const brushes = this.pending;
    this.pending = [];
    for (const player of this.players.values()) player.brushesThisTick = 0;

    advanceTick(
      this.world,
      brushes.map(([material, radius, x, y]): Brush => ({ material, radius, x, y })),
    );
    this.broadcast({ t: 'tick', n, brushes });

    if (this.world.tick % this.config.hashInterval === 0) {
      this.hashHistory.set(this.world.tick, hashCells(this.world.cells));
      const oldest = this.world.tick - HASH_HISTORY * this.config.hashInterval;
      this.hashHistory.delete(oldest);
    }

    if (this.cursorsDirty && this.world.tick % 2 === 0) {
      this.cursorsDirty = false;
      const cursors = [...this.players.values()].flatMap((p) => (p.cursor ? [p.cursor] : []));
      this.broadcast({ t: 'cursors', cursors });
    }
  }

  dispose(): void {
    this.stop();
    for (const player of this.players.values()) player.peer.close();
    this.players.clear();
  }

  private start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 1000 / this.config.tickRateHz);
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private playerList(): PlayerInfo[] {
    return [...this.players.values()].map(({ id, name, hue }) => ({ id, name, hue }));
  }

  private broadcast(message: ServerMessage, exceptPlayerId?: number): void {
    const payload = JSON.stringify(message);
    for (const player of this.players.values()) {
      if (player.id !== exceptPlayerId) player.peer.send(payload);
    }
  }
}
