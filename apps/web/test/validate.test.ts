import { describe, expect, it } from 'vitest';
import { createWorld, encodeCells } from '@grainfall/sim';
import { WORLD_HEIGHT, WORLD_WIDTH, type WelcomeMessage } from '@grainfall/protocol';
import {
  sanitizeBrushes,
  sanitizeCursors,
  sanitizePlayers,
  validateSnapshot,
  validateWelcome,
} from '../src/net/validate';

function welcome(overrides: Partial<WelcomeMessage> = {}): WelcomeMessage {
  const world = createWorld(WORLD_WIDTH, WORLD_HEIGHT, 5);
  world.cells[1000] = 2;
  return {
    t: 'welcome',
    you: 3,
    room: 'sandbox',
    width: WORLD_WIDTH,
    height: WORLD_HEIGHT,
    seed: 5,
    tickRate: 30,
    hashInterval: 30,
    tick: 12,
    cells: encodeCells(world.cells),
    players: [{ id: 3, name: 'Ada', hue: 100 }],
    ...overrides,
  };
}

describe('sanitizeBrushes', () => {
  it('passes well-formed brushes through unchanged', () => {
    expect(sanitizeBrushes([[2, 5, 10, 20]])).toEqual([{ material: 2, radius: 5, x: 10, y: 20 }]);
  });

  it('drops anything out of range or malformed', () => {
    const hostile = [
      [2, 9999, 10, 10], // enormous radius would mean a huge GPU dispatch
      [2, 0, 10, 10],
      [9, 3, 10, 10],
      [2, 3, -1, 10],
      [2, 3, 10, WORLD_HEIGHT],
      [2, 3.5, 10, 10],
      ['2', 3, 10, 10],
      [2, 3, 10],
      null,
      'brush',
    ];
    expect(sanitizeBrushes(hostile)).toEqual([]);
    expect(sanitizeBrushes('nope')).toEqual([]);
  });

  it('caps how many brushes one tick can carry', () => {
    const many = Array.from({ length: 5000 }, () => [1, 1, 1, 1]);
    expect(sanitizeBrushes(many)).toHaveLength(1024);
  });
});

describe('sanitizePlayers and sanitizeCursors', () => {
  it('keeps valid entries, trims names and normalises hues', () => {
    const players = sanitizePlayers([
      { id: 1, name: 'x'.repeat(100), hue: -30 },
      { id: 'two', name: 'bad', hue: 1 },
      { id: 4, name: 'Grace', hue: Number.NaN },
      7,
    ]);
    expect(players).toEqual([
      { id: 1, name: 'x'.repeat(24), hue: 330 },
      { id: 4, name: 'Grace', hue: 0 },
    ]);
  });

  it('drops cursors outside the world', () => {
    const cursors = sanitizeCursors([
      { id: 1, x: 5, y: 6, m: 2, r: 4 },
      { id: 2, x: 500, y: 6, m: 2, r: 4 },
      { id: 3, x: 5, y: 6, m: 2, r: 400 },
    ]);
    expect(cursors).toEqual([{ id: 1, x: 5, y: 6, m: 2, r: 4 }]);
  });
});

describe('validateWelcome', () => {
  it('decodes a good welcome', () => {
    const result = validateWelcome(welcome());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.cells[1000]).toBe(2);
    expect(result.value.tick).toBe(12);
    expect(result.value.hashInterval).toBe(30);
  });

  it('rejects a world size this client was not built for', () => {
    expect(validateWelcome(welcome({ width: 512, height: 512 })).ok).toBe(false);
  });

  it('rejects corrupt snapshots instead of throwing', () => {
    expect(validateWelcome(welcome({ cells: '!!!not base64!!!' })).ok).toBe(false);
    expect(validateWelcome(welcome({ cells: encodeCells(new Uint8Array(10)) })).ok).toBe(false);
  });

  it('rejects nonsense numbers', () => {
    expect(validateWelcome(welcome({ tickRate: 0 })).ok).toBe(false);
    expect(validateWelcome(welcome({ tickRate: 100_000 })).ok).toBe(false);
    expect(validateWelcome(welcome({ seed: -1 })).ok).toBe(false);
    expect(validateWelcome(welcome({ tick: 1.5 })).ok).toBe(false);
  });

  it('falls back to the default hash interval rather than trusting a bad one', () => {
    const result = validateWelcome(welcome({ hashInterval: 0 }));
    expect(result.ok && result.value.hashInterval).toBe(30);
  });
});

describe('validateSnapshot', () => {
  it('accepts a good snapshot and rejects a bad one', () => {
    const cells = new Uint8Array(WORLD_WIDTH * WORLD_HEIGHT);
    cells[5] = 3;
    const good = validateSnapshot({ t: 'snapshot', reason: 'resync', tick: 90, cells: encodeCells(cells) });
    expect(good.ok && good.value.cells[5]).toBe(3);
    expect(validateSnapshot({ t: 'snapshot', reason: 'resync', tick: -4, cells: encodeCells(cells) }).ok).toBe(false);
  });
});
