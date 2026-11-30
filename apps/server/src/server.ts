import { randomInt } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import {
  HASH_INTERVAL_TICKS,
  MAX_MESSAGE_BYTES,
  TICK_RATE_HZ,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  parseClientMessage,
  type ErrorMessage,
} from '@grainfall/protocol';
import { Room, type Peer, type Player, type RoomStats } from './room';

export interface GameServerOptions {
  port?: number;
  host?: string;
  tickRateHz?: number;
  hashInterval?: number;
  maxRooms?: number;
  maxPlayersPerRoom?: number;
  roomIdleMs?: number;
  allowedOrigins?: string[];
}

export interface GameServer {
  app: FastifyInstance;
  url: string;
  rooms: Map<string, Room>;
  stats(): { rooms: RoomStats[] };
  close(): Promise<void>;
}

const HELLO_TIMEOUT_MS = 5000;
const MAX_BUFFERED_BYTES = 1_000_000;
const MESSAGES_PER_SECOND = 240;
const DEFAULT_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

/**
 * Parses a comma-separated ALLOWED_ORIGINS value (for example the GitHub Pages site) and adds it to the
 * local dev origins. Returns undefined when nothing is configured so the defaults apply. Invalid entries
 * throw so a typo fails at startup instead of silently locking players out.
 */
export function parseAllowedOrigins(value: string | undefined): string[] | undefined {
  const extra = (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      let url: URL;
      try {
        url = new URL(entry);
      } catch {
        throw new Error(`ALLOWED_ORIGINS entry is not a valid origin: ${entry}`);
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error(`ALLOWED_ORIGINS entry must be http(s): ${entry}`);
      }
      return url.origin;
    });
  return extra.length === 0 ? undefined : [...new Set([...DEFAULT_ORIGINS, ...extra])];
}

/** Browsers always send Origin on WebSocket upgrades; reject pages we don't recognise. */
export function isOriginAllowed(origin: string | undefined, host: string | undefined, allowed: readonly string[]): boolean {
  if (origin === undefined) return true;
  if (allowed.includes(origin)) return true;
  try {
    return host !== undefined && new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function createGameServer(options: GameServerOptions = {}): Promise<GameServer> {
  const tickRateHz = options.tickRateHz ?? TICK_RATE_HZ;
  const hashInterval = options.hashInterval ?? HASH_INTERVAL_TICKS;
  const maxRooms = options.maxRooms ?? 64;
  const maxPlayers = options.maxPlayersPerRoom ?? 16;
  const roomIdleMs = options.roomIdleMs ?? 5 * 60_000;
  const allowedOrigins = options.allowedOrigins ?? DEFAULT_ORIGINS;

  const app = Fastify({ logger: false });
  await app.register(websocket, { options: { maxPayload: MAX_MESSAGE_BYTES } });
  const rooms = new Map<string, Room>();

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [id, room] of rooms) {
      if (room.emptySince !== null && now - room.emptySince > roomIdleMs) {
        room.dispose();
        rooms.delete(id);
      }
    }
  }, Math.min(roomIdleMs, 30_000));
  sweep.unref();

  const stats = () => ({ rooms: [...rooms.values()].map((room) => room.stats()) });

  app.get('/health', async () => ({ ok: true, ...stats() }));

  app.get('/ws', { websocket: true }, (socket, request) => {
    if (!isOriginAllowed(request.headers.origin, request.headers.host, allowedOrigins)) {
      socket.close(1008, 'origin not allowed');
      return;
    }

    const peer: Peer = {
      send(message) {
        if (socket.readyState !== socket.OPEN) return;
        if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
          socket.close(1013, 'slow consumer');
          return;
        }
        socket.send(message);
      },
      close() {
        socket.close(1001, 'server shutting down');
      },
    };

    const fail = (code: ErrorMessage['code'], message: string) => {
      peer.send(JSON.stringify({ t: 'error', code, message } satisfies ErrorMessage));
      socket.close(1008, code);
    };

    let room: Room | null = null;
    let player: Player | null = null;
    let tokens = MESSAGES_PER_SECOND;
    let lastRefill = Date.now();
    const helloTimer = setTimeout(() => fail('hello-timeout', 'hello not received in time'), HELLO_TIMEOUT_MS);

    socket.on('message', (data, isBinary) => {
      const now = Date.now();
      tokens = Math.min(MESSAGES_PER_SECOND, tokens + ((now - lastRefill) / 1000) * MESSAGES_PER_SECOND);
      lastRefill = now;
      if (tokens < 1) return;
      tokens -= 1;

      const message = isBinary ? null : parseClientMessage(data.toString());
      if (!message) return fail('bad-message', 'malformed message');

      if (!player || !room) {
        if (message.t !== 'hello') return fail('bad-message', 'expected hello');
        let target = rooms.get(message.room);
        if (!target) {
          if (rooms.size >= maxRooms) return fail('too-many-rooms', 'server is at room capacity');
          target = new Room({
            id: message.room,
            width: WORLD_WIDTH,
            height: WORLD_HEIGHT,
            seed: randomInt(0, 2 ** 32),
            tickRateHz,
            hashInterval,
            maxPlayers,
            maxBrushesPerPlayerPerTick: 32,
          });
          rooms.set(message.room, target);
        }
        const joined = target.join(message.name, peer);
        if (!joined) return fail('room-full', 'room is full');
        clearTimeout(helloTimer);
        room = target;
        player = joined;
        return;
      }

      switch (message.t) {
        case 'paint':
          room.paint(player.id, message.m, message.r, message.pts);
          break;
        case 'cursor':
          room.moveCursor(player.id, { x: message.x, y: message.y, m: message.m, r: message.r });
          break;
        case 'hash':
          room.verifyHash(player.id, message.tick, message.hash);
          break;
        case 'hello':
          fail('bad-message', 'already joined');
          break;
      }
    });

    socket.on('close', () => {
      clearTimeout(helloTimer);
      if (room && player) room.leave(player.id);
    });
    socket.on('error', () => socket.terminate());
  });

  const host = options.host ?? '127.0.0.1';
  await app.listen({ port: options.port ?? 0, host });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : (options.port ?? 0);

  return {
    app,
    url: `ws://${host}:${port}/ws`,
    rooms,
    stats,
    async close() {
      clearInterval(sweep);
      for (const room of rooms.values()) room.dispose();
      rooms.clear();
      await app.close();
    },
  };
}
