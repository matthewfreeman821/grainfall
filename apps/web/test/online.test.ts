import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Material, createWorld, encodeCells } from '@grainfall/sim';
import { WORLD_HEIGHT, WORLD_WIDTH, type PlayerInfo } from '@grainfall/protocol';
import { createGameServer, type GameServer } from '../../server/src/server';
import { CpuBackend } from '../src/gpu/cpuBackend';
import { Lockstep } from '../src/game/lockstep';
import { OnlineClient, type ConnectionState } from '../src/net/onlineClient';

/** A full client stack minus the DOM: real OnlineClient + Lockstep + CPU backend. */
class Peer {
  readonly backend = new CpuBackend(WORLD_WIDTH, WORLD_HEIGHT, 0, false);
  readonly hashes = new Map<number, number>();
  readonly lockstep: Lockstep;
  readonly client: OnlineClient;
  state: ConnectionState = 'connecting';
  detail: string | null = null;
  players: PlayerInfo[] = [];
  resyncTick = -1;
  resyncs = 0;
  gaps = 0;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(url: string, room: string, name: string, WebSocketImpl?: typeof WebSocket, connectTimeoutMs?: number) {
    this.lockstep = new Lockstep({
      backend: this.backend,
      hashInterval: 0,
      onHash: (tick, hash) => {
        this.hashes.set(tick, hash);
        this.client.sendHash(tick, hash);
      },
      onGap: () => {
        this.gaps += 1;
      },
    });
    this.client = new OnlineClient({
      url,
      room,
      name,
      lockstep: this.lockstep,
      WebSocketImpl,
      connectTimeoutMs,
      events: {
        onState: (state, detail) => {
          this.state = state;
          this.detail = detail;
        },
        onWelcome: () => undefined,
        onPlayers: (players) => {
          this.players = players;
        },
        onCursors: () => undefined,
        onResync: () => {
          this.resyncs += 1;
          this.resyncTick = this.backend.tick;
        },
      },
    });
    this.timer = setInterval(() => this.lockstep.pump(), 2);
    this.client.connect();
  }

  stop(): void {
    clearInterval(this.timer);
    this.client.close();
  }
}

async function until(condition: () => boolean, what: string, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function commonTicks(a: Peer, b: Peer, after = -1): number[] {
  return [...a.hashes.keys()].filter((tick) => tick > after && b.hashes.has(tick));
}

describe('lockstep clients against the real server', () => {
  let server: GameServer;
  const peers: Peer[] = [];

  const join = async (room: string, name: string) => {
    const peer = new Peer(server.url, room, name);
    peers.push(peer);
    await until(() => peer.state === 'online', `${name} to connect`);
    return peer;
  };

  beforeEach(async () => {
    server = await createGameServer({ tickRateHz: 100, hashInterval: 5 });
  });

  afterEach(async () => {
    for (const peer of peers.splice(0)) peer.stop();
    await server.close();
  });

  it('keeps two clients in agreement while one of them paints', async () => {
    const ada = await join('shared', 'Ada');
    const grace = await join('shared', 'Grace');
    await until(() => ada.players.length === 2, 'both players to be listed');

    ada.client.sendPaint(Material.Sand, 8, [[100, 20], [104, 20], [108, 22]]);
    grace.client.sendPaint(Material.Water, 6, [[60, 15]]);
    grace.client.sendPaint(Material.Wall, 5, [[100, 150]]);

    await until(() => commonTicks(ada, grace).length >= 15, 'matching hash reports');
    for (const tick of commonTicks(ada, grace)) expect(ada.hashes.get(tick)).toBe(grace.hashes.get(tick));
    expect(ada.resyncs).toBe(0);
    expect(grace.resyncs).toBe(0);
    expect(ada.gaps + grace.gaps).toBe(0);

    const [room] = server.stats().rooms;
    expect(room!.hashesVerified).toBeGreaterThan(10);
    expect(await ada.backend.readCells()).not.toEqual(createWorld(WORLD_WIDTH, WORLD_HEIGHT, 0).cells);
  });

  it('lets a late joiner catch up from the snapshot and agree with everyone else', async () => {
    const ada = await join('late', 'Ada');
    ada.client.sendPaint(Material.Sand, 10, [[128, 30]]);
    await until(() => ada.backend.tick > 60, 'the world to evolve');

    const grace = await join('late', 'Grace');
    await until(() => commonTicks(ada, grace).length >= 5, 'matching hash reports after joining');
    for (const tick of commonTicks(ada, grace)) expect(ada.hashes.get(tick)).toBe(grace.hashes.get(tick));
    expect(grace.resyncs).toBe(0);
  });

  it('is resynced by the server when a client silently diverges', async () => {
    const ada = await join('drift', 'Ada');
    const grace = await join('drift', 'Grace');
    ada.client.sendPaint(Material.Sand, 8, [[100, 20]]);
    await until(() => commonTicks(ada, grace).length >= 5, 'a stable baseline');

    const cells = await grace.backend.readCells();
    cells.fill(Material.Wall, 0, 5000);
    grace.backend.load(cells, grace.backend.tick, 0);

    await until(() => grace.resyncs >= 1, 'the server to send a resync');
    const recovered = grace.resyncTick;
    await until(() => commonTicks(ada, grace, recovered + 5).length >= 5, 'agreement after the resync');
    for (const tick of commonTicks(ada, grace, recovered + 5)) expect(ada.hashes.get(tick)).toBe(grace.hashes.get(tick));
  });

  it('reports a clear reason when the server is not there', async () => {
    const peer = new Peer('ws://127.0.0.1:1/ws', 'nowhere', 'Ada');
    peers.push(peer);
    await until(() => peer.state === 'closed', 'the failed connection to be reported');
    expect(peer.detail).toMatch(/could not connect/i);
  });
});

/** Just enough of the WebSocket API for OnlineClient to talk to a scripted "server". */
class FakeSocket {
  static last: FakeSocket;
  readyState = 0;
  readonly sent: Array<Record<string, unknown>> = [];
  private readonly listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor(readonly url: string) {
    FakeSocket.last = this;
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(): void {
    this.readyState = 3;
  }

  open(): void {
    this.readyState = 1;
    this.emit('open', {});
  }

  serve(message: unknown): void {
    this.emit('message', { data: JSON.stringify(message) });
  }

  hangUp(reason: string): void {
    this.readyState = 3;
    this.emit('close', { reason });
  }

  private emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const asWebSocket = FakeSocket as unknown as typeof WebSocket;

function goodWelcome(overrides: Record<string, unknown> = {}) {
  return {
    t: 'welcome',
    you: 1,
    room: 'fake',
    width: WORLD_WIDTH,
    height: WORLD_HEIGHT,
    seed: 7,
    tickRate: 30,
    hashInterval: 30,
    tick: 0,
    cells: encodeCells(new Uint8Array(WORLD_WIDTH * WORLD_HEIGHT)),
    players: [{ id: 1, name: 'Ada', hue: 10 }],
    ...overrides,
  };
}

describe('OnlineClient against a misbehaving server', () => {
  const peers: Peer[] = [];
  afterEach(() => {
    for (const peer of peers.splice(0)) peer.stop();
  });

  const connect = (timeoutMs?: number) => {
    const peer = new Peer('ws://fake/ws', 'fake', 'Ada', asWebSocket, timeoutMs);
    peers.push(peer);
    return { peer, socket: FakeSocket.last };
  };

  it('introduces itself on open, and only sends hashes and paint once welcomed', () => {
    const { peer, socket } = connect();
    peer.client.sendPaint(1, 3, [[1, 1]]);
    peer.client.sendHash(30, 1);
    expect(socket.sent).toEqual([]);

    socket.open();
    expect(socket.sent).toEqual([{ t: 'hello', room: 'fake', name: 'Ada' }]);
    peer.client.sendHash(30, 1);
    expect(socket.sent).toHaveLength(1);

    socket.serve(goodWelcome());
    expect(peer.state).toBe('online');
    peer.client.sendHash(30, 99);
    expect(socket.sent.at(-1)).toEqual({ t: 'hash', tick: 30, hash: 99 });
  });

  it('splits long strokes into small paint messages', () => {
    const { peer, socket } = connect();
    socket.open();
    socket.serve(goodWelcome());
    const points = Array.from({ length: 30 }, (_, i) => [i, 5] as const);
    peer.client.sendPaint(2, 4, points);
    const paints = socket.sent.filter((message) => message.t === 'paint');
    expect(paints.map((message) => (message.pts as unknown[]).length)).toEqual([12, 12, 6]);
  });

  it('refuses a world of the wrong size', () => {
    const { peer, socket } = connect();
    socket.open();
    socket.serve(goodWelcome({ width: 64, height: 64 }));
    expect(peer.state).toBe('closed');
    expect(peer.detail).toMatch(/cannot use/i);
  });

  it('ignores out-of-range brushes in a tick instead of simulating them', async () => {
    const { peer, socket } = connect();
    socket.open();
    socket.serve(goodWelcome());
    socket.serve({
      t: 'tick',
      n: 0,
      brushes: [
        [Material.Sand, 100_000, 5, 5],
        [Material.Sand, 3, 40, 40],
      ],
    });
    expect(peer.lockstep.pump(1000)).toBe(1);

    const cells = await peer.backend.readCells();
    const filled = cells.reduce((count, cell) => count + (cell === Material.Sand ? 1 : 0), 0);
    expect(filled).toBeGreaterThan(0);
    expect(filled).toBeLessThan(60);
  });

  it('translates the server refusing the origin into advice', () => {
    const { peer, socket } = connect();
    socket.open();
    socket.hangUp('origin not allowed');
    expect(peer.state).toBe('closed');
    expect(peer.detail).toMatch(/ALLOWED_ORIGINS/);
  });

  it('gives up if the server never answers', async () => {
    const { peer } = connect(30);
    await until(() => peer.state === 'closed', 'the timeout');
    expect(peer.detail).toMatch(/did not answer/i);
  });
});
