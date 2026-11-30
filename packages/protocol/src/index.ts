import { z } from 'zod';
import { MAX_BRUSH_RADIUS } from '@grainfall/sim';

export const WORLD_WIDTH = 256;
export const WORLD_HEIGHT = 256;
export const TICK_RATE_HZ = 30;
/** Clients report a state hash whenever the completed tick count is a multiple of this. */
export const HASH_INTERVAL_TICKS = 30;
export const MAX_NAME_LENGTH = 24;
export const MAX_POINTS_PER_PAINT = 32;
export const MAX_MESSAGE_BYTES = 2048;
export const ROOM_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** [material, radius, x, y] */
export type BrushTuple = [number, number, number, number];

const uint32 = z.number().int().min(0).max(0xffffffff);
const material = z.number().int().min(0).max(3);
const radius = z.number().int().min(1).max(MAX_BRUSH_RADIUS);
const gridX = z.number().int().min(0).max(WORLD_WIDTH - 1);
const gridY = z.number().int().min(0).max(WORLD_HEIGHT - 1);

export const clientMessageSchema = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('hello'),
    room: z.string().regex(ROOM_ID_PATTERN),
    name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  }),
  z.object({
    t: z.literal('paint'),
    m: material,
    r: radius,
    pts: z.array(z.tuple([gridX, gridY])).min(1).max(MAX_POINTS_PER_PAINT),
  }),
  z.object({ t: z.literal('cursor'), x: gridX, y: gridY, m: material, r: radius }),
  z.object({ t: z.literal('hash'), tick: uint32, hash: uint32 }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;

export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > MAX_MESSAGE_BYTES) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = clientMessageSchema.safeParse(json);
  return result.success ? result.data : null;
}

export interface PlayerInfo {
  id: number;
  name: string;
  hue: number;
}

export interface CursorInfo {
  id: number;
  x: number;
  y: number;
  m: number;
  r: number;
}

export interface WelcomeMessage {
  t: 'welcome';
  you: number;
  room: string;
  width: number;
  height: number;
  seed: number;
  tickRate: number;
  hashInterval: number;
  /** Completed ticks at the moment of the snapshot; the next `tick` message has n === tick. */
  tick: number;
  cells: string;
  players: PlayerInfo[];
}

export interface SnapshotMessage {
  t: 'snapshot';
  reason: 'resync';
  tick: number;
  cells: string;
}

export interface TickMessage {
  t: 'tick';
  /** Index of the tick to execute (equals completed ticks before executing). */
  n: number;
  brushes: BrushTuple[];
}

export interface PlayersMessage {
  t: 'players';
  players: PlayerInfo[];
}

export interface CursorsMessage {
  t: 'cursors';
  cursors: CursorInfo[];
}

export interface ErrorMessage {
  t: 'error';
  code: 'bad-message' | 'room-full' | 'too-many-rooms' | 'slow-consumer' | 'hello-timeout';
  message: string;
}

export type ServerMessage =
  | WelcomeMessage
  | SnapshotMessage
  | TickMessage
  | PlayersMessage
  | CursorsMessage
  | ErrorMessage;

export function parseServerMessage(raw: string): ServerMessage | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value === 'object' && value !== null && typeof (value as { t?: unknown }).t === 'string') {
      return value as ServerMessage;
    }
  } catch {
    // fall through
  }
  return null;
}
