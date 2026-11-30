import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashCells, Material } from '@grainfall/sim';
import { createGameServer, isOriginAllowed, parseAllowedOrigins, type GameServer } from '../src/server';
import { TestClient, waitFor } from './helpers';

let server: GameServer;
const clients: TestClient[] = [];

async function join(room: string, name: string): Promise<TestClient> {
  const client = await TestClient.join(server.url, room, name);
  clients.push(client);
  return client;
}

beforeEach(async () => {
  server = await createGameServer({ tickRateHz: 200, hashInterval: 5 });
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await server.close();
});

describe('lockstep over a real socket', () => {
  it('keeps painters and a late joiner bit-identical to the server', async () => {
    const a = await join('lab', 'Ada');
    a.send({ t: 'paint', m: Material.Sand, r: 6, pts: [[100, 20], [110, 20], [120, 20]] });
    a.send({ t: 'paint', m: Material.Wall, r: 3, pts: [[110, 200]] });
    await waitFor(() => (a.world?.tick ?? 0) > 40);

    const b = await join('lab', 'Grace');
    expect(b.world!.tick).toBeGreaterThan(0);
    expect(b.world!.cells.some((m) => m === Material.Sand)).toBe(true);

    b.send({ t: 'paint', m: Material.Water, r: 5, pts: [[60, 30]] });
    await waitFor(() => a.hashesSent >= 12 && b.hashesSent >= 6);

    const room = server.rooms.get('lab')!;
    expect(room.stats().desyncs).toBe(0);
    expect(room.stats().hashesVerified).toBeGreaterThanOrEqual(10);
    expect(a.gaps + b.gaps).toBe(0);
    expect(a.resyncs + b.resyncs).toBe(0);
    expect(hashCells(a.world!.cells)).not.toBe(0);
  });

  it('resyncs a client that reports a diverged state', async () => {
    const a = await join('drift', 'Ada');
    a.send({ t: 'paint', m: Material.Sand, r: 5, pts: [[50, 10]] });
    a.autoHash = false;
    await waitFor(() => (a.world?.tick ?? 0) > 20);

    const tick = Math.floor(a.world!.tick / 5) * 5 - 5;
    a.send({ t: 'hash', tick, hash: 12345 });
    await waitFor(() => a.resyncs === 1);

    const room = server.rooms.get('drift')!;
    expect(room.stats().desyncs).toBe(1);

    a.autoHash = true;
    const before = a.hashesSent;
    await waitFor(() => a.hashesSent >= before + 4);
    expect(room.stats().desyncs).toBe(1);
  });

  it('separates rooms', async () => {
    const a = await join('one', 'Ada');
    const b = await join('two', 'Grace');
    a.send({ t: 'paint', m: Material.Sand, r: 8, pts: [[128, 10]] });
    await waitFor(() => a.world!.cells.some((m) => m === Material.Sand));
    const mark = a.world!.tick;
    await waitFor(() => a.world!.tick > mark + 5 && b.world!.tick > 5);
    expect(b.world!.cells.every((m) => m === Material.Empty)).toBe(true);
  });
});

describe('hostile input', () => {
  it('closes the connection on malformed messages', async () => {
    const client = await TestClient.connect(server.url);
    clients.push(client);
    client.sendRaw('{"t":"hello"');
    await waitFor(() => client.closed);
    expect(client.errors).toContain('bad-message');
  });

  it('requires hello first and validates room ids', async () => {
    const early = await TestClient.connect(server.url);
    clients.push(early);
    early.send({ t: 'paint', m: 1, r: 2, pts: [[1, 1]] });
    await waitFor(() => early.closed);
    expect(early.errors).toContain('bad-message');

    const bad = await TestClient.join(server.url, '../secret', 'x');
    clients.push(bad);
    await waitFor(() => bad.closed);
    expect(bad.errors).toContain('bad-message');
  });

  it('enforces room capacity', async () => {
    await server.close();
    server = await createGameServer({ tickRateHz: 200, maxPlayersPerRoom: 1 });
    await join('tiny', 'Ada');
    const second = await TestClient.join(server.url, 'tiny', 'Grace');
    clients.push(second);
    await waitFor(() => second.closed);
    expect(second.errors).toContain('room-full');
  });
});

describe('origin policy', () => {
  const allowed = ['http://localhost:5173'];
  it('allows non-browser clients, listed origins and same-origin pages', () => {
    expect(isOriginAllowed(undefined, 'x', allowed)).toBe(true);
    expect(isOriginAllowed('http://localhost:5173', 'x', allowed)).toBe(true);
    expect(isOriginAllowed('http://game.test:8787', 'game.test:8787', allowed)).toBe(true);
  });
  it('rejects foreign pages and garbage', () => {
    expect(isOriginAllowed('https://evil.example', 'localhost:8787', allowed)).toBe(false);
    expect(isOriginAllowed('not a url', 'localhost:8787', allowed)).toBe(false);
  });
  it('adds ALLOWED_ORIGINS to the local defaults and rejects typos', () => {
    expect(parseAllowedOrigins(undefined)).toBeUndefined();
    expect(parseAllowedOrigins('  ')).toBeUndefined();
    const origins = parseAllowedOrigins('https://someone.github.io/, https://other.example:8443');
    expect(origins).toContain('http://localhost:5173');
    expect(origins).toContain('https://someone.github.io');
    expect(origins).toContain('https://other.example:8443');
    expect(() => parseAllowedOrigins('someone.github.io')).toThrow();
    expect(() => parseAllowedOrigins('ftp://example.com')).toThrow();
  });
});
