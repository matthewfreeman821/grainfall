import { describe, expect, it } from 'vitest';
import { hashCells } from '@grainfall/sim';
import type { ServerMessage } from '@grainfall/protocol';
import { Room, type Peer } from '../src/room';

function fakePeer() {
  const received: ServerMessage[] = [];
  const peer: Peer = {
    send: (message) => received.push(JSON.parse(message) as ServerMessage),
    close: () => undefined,
  };
  return { peer, received };
}

function makeRoom(overrides: Partial<ConstructorParameters<typeof Room>[0]> = {}): Room {
  return new Room({
    id: 'unit',
    width: 64,
    height: 64,
    seed: 42,
    tickRateHz: 30,
    hashInterval: 2,
    maxPlayers: 2,
    maxBrushesPerPlayerPerTick: 3,
    ...overrides,
  });
}

describe('Room', () => {
  it('caps brushes per player per tick and resets the budget each tick', () => {
    const room = makeRoom();
    const { peer, received } = fakePeer();
    const player = room.join('Ada', peer)!;
    room.paint(player.id, 2, 2, [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]);
    room.tick();
    room.paint(player.id, 2, 2, [[9, 9]]);
    room.tick();
    room.dispose();

    const ticks = received.filter((m) => m.t === 'tick');
    expect(ticks[0]).toMatchObject({ n: 0, brushes: [[2, 2, 1, 1], [2, 2, 2, 2], [2, 2, 3, 3]] });
    expect(ticks[1]).toMatchObject({ n: 1, brushes: [[2, 2, 9, 9]] });
  });

  it('sends a welcome snapshot that matches the world at that tick', () => {
    const room = makeRoom();
    const first = fakePeer();
    const ada = room.join('Ada', first.peer)!;
    room.paint(ada.id, 2, 4, [[30, 10]]);
    for (let i = 0; i < 10; i++) room.tick();

    const second = fakePeer();
    room.join('Grace', second.peer);
    const welcome = second.received[0];
    room.dispose();
    expect(welcome).toMatchObject({ t: 'welcome', tick: 10, width: 64, height: 64, seed: 42 });
  });

  it('rejects joins beyond capacity and drops the timer when empty', () => {
    const room = makeRoom({ maxPlayers: 1 });
    const a = fakePeer();
    const player = room.join('Ada', a.peer)!;
    expect(room.join('Grace', fakePeer().peer)).toBeNull();
    room.leave(player.id);
    expect(room.playerCount).toBe(0);
    expect(room.emptySince).not.toBeNull();
  });

  it('answers a mismatched hash with a snapshot and counts it', () => {
    const room = makeRoom();
    const { peer, received } = fakePeer();
    const player = room.join('Ada', peer)!;
    room.paint(player.id, 2, 3, [[30, 10]]);
    room.tick();
    room.tick();
    const goodHash = hashCells(room.world.cells);

    room.verifyHash(player.id, 2, goodHash);
    expect(room.stats()).toMatchObject({ hashesVerified: 1, desyncs: 0 });

    room.verifyHash(player.id, 2, goodHash ^ 1);
    expect(room.stats()).toMatchObject({ hashesVerified: 2, desyncs: 1 });
    expect(received.at(-1)).toMatchObject({ t: 'snapshot', reason: 'resync', tick: 2 });

    room.verifyHash(player.id, 999, 0);
    expect(room.stats().hashesVerified).toBe(2);
    room.dispose();
  });
});
