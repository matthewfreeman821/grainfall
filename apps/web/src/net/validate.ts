import { MAX_BRUSH_RADIUS, decodeCells, type Brush } from '@grainfall/sim';
import {
  HASH_INTERVAL_TICKS,
  MAX_NAME_LENGTH,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type BrushTuple,
  type CursorInfo,
  type PlayerInfo,
  type SnapshotMessage,
  type WelcomeMessage,
} from '@grainfall/protocol';

/**
 * The client talks to a server the user typed in, so nothing it sends is trusted.
 * A well-behaved server never trips any of these checks; they exist so a hostile
 * one cannot make us dispatch enormous GPU workloads or index out of range.
 */

const MAX_BRUSHES_PER_TICK = 1024;
const MAX_PLAYERS = 64;
const UINT32_MAX = 0xffffffff;

const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

export function sanitizeBrushes(tuples: unknown): Brush[] {
  if (!Array.isArray(tuples)) return [];
  const brushes: Brush[] = [];
  for (const tuple of tuples.slice(0, MAX_BRUSHES_PER_TICK) as unknown[]) {
    if (!Array.isArray(tuple) || tuple.length !== 4) continue;
    const [material, radius, x, y] = tuple as BrushTuple;
    if (!isInt(material, 0, 3) || !isInt(radius, 1, MAX_BRUSH_RADIUS)) continue;
    if (!isInt(x, 0, WORLD_WIDTH - 1) || !isInt(y, 0, WORLD_HEIGHT - 1)) continue;
    brushes.push({ material, radius, x, y });
  }
  return brushes;
}

export function sanitizePlayers(players: unknown): PlayerInfo[] {
  if (!Array.isArray(players)) return [];
  const result: PlayerInfo[] = [];
  for (const player of players.slice(0, MAX_PLAYERS) as Partial<PlayerInfo>[]) {
    if (typeof player !== 'object' || player === null) continue;
    if (!isInt(player.id, 0, UINT32_MAX) || typeof player.name !== 'string') continue;
    const hue = typeof player.hue === 'number' && Number.isFinite(player.hue) ? ((player.hue % 360) + 360) % 360 : 0;
    result.push({ id: player.id, name: player.name.slice(0, MAX_NAME_LENGTH), hue });
  }
  return result;
}

export function sanitizeCursors(cursors: unknown): CursorInfo[] {
  if (!Array.isArray(cursors)) return [];
  const result: CursorInfo[] = [];
  for (const cursor of cursors.slice(0, MAX_PLAYERS) as Partial<CursorInfo>[]) {
    if (typeof cursor !== 'object' || cursor === null) continue;
    if (!isInt(cursor.id, 0, UINT32_MAX) || !isInt(cursor.m, 0, 3) || !isInt(cursor.r, 1, MAX_BRUSH_RADIUS)) continue;
    if (!isInt(cursor.x, 0, WORLD_WIDTH - 1) || !isInt(cursor.y, 0, WORLD_HEIGHT - 1)) continue;
    result.push({ id: cursor.id, x: cursor.x, y: cursor.y, m: cursor.m, r: cursor.r });
  }
  return result;
}

export interface ValidWorld {
  cells: Uint8Array;
  tick: number;
}

export interface ValidWelcome extends ValidWorld {
  you: number;
  seed: number;
  room: string;
  tickRate: number;
  hashInterval: number;
  players: PlayerInfo[];
}

export type Validated<T> = { ok: true; value: T } | { ok: false; error: string };

function decodeWorld(cells: unknown, tick: unknown): Validated<ValidWorld> {
  if (!isInt(tick, 0, UINT32_MAX)) return { ok: false, error: 'invalid tick' };
  if (typeof cells !== 'string') return { ok: false, error: 'invalid snapshot' };
  try {
    return { ok: true, value: { cells: decodeCells(cells, WORLD_WIDTH * WORLD_HEIGHT), tick } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'invalid snapshot' };
  }
}

export function validateWelcome(message: WelcomeMessage): Validated<ValidWelcome> {
  if (message.width !== WORLD_WIDTH || message.height !== WORLD_HEIGHT) {
    return { ok: false, error: `unsupported world size ${message.width}x${message.height}` };
  }
  if (!isInt(message.seed, 0, UINT32_MAX)) return { ok: false, error: 'invalid seed' };
  if (!isInt(message.you, 0, UINT32_MAX)) return { ok: false, error: 'invalid player id' };
  if (!isInt(message.tickRate, 1, 120)) return { ok: false, error: 'invalid tick rate' };
  const hashInterval = isInt(message.hashInterval, 1, 10_000) ? message.hashInterval : HASH_INTERVAL_TICKS;
  const world = decodeWorld(message.cells, message.tick);
  if (!world.ok) return world;
  return {
    ok: true,
    value: {
      ...world.value,
      you: message.you,
      seed: message.seed,
      room: typeof message.room === 'string' ? message.room.slice(0, 32) : '',
      tickRate: message.tickRate,
      hashInterval,
      players: sanitizePlayers(message.players),
    },
  };
}

export function validateSnapshot(message: SnapshotMessage): Validated<ValidWorld> {
  return decodeWorld(message.cells, message.tick);
}
