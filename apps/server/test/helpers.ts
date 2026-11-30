import {
  advanceTick,
  createWorld,
  decodeCells,
  hashCells,
  type Brush,
  type World,
} from '@grainfall/sim';
import { parseServerMessage, type ClientMessage, type ServerMessage } from '@grainfall/protocol';

/** A headless lockstep client: replays tick messages through the real CPU simulation. */
export class TestClient {
  world: World | null = null;
  playerId = 0;
  hashInterval = 30;
  autoHash = true;
  hashesSent = 0;
  resyncs = 0;
  gaps = 0;
  errors: string[] = [];
  closed = false;
  readonly messages: ServerMessage[] = [];

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', (event) => this.onMessage(String(event.data)));
    socket.addEventListener('close', () => {
      this.closed = true;
    });
  }

  static connect(url: string): Promise<TestClient> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      const client = new TestClient(socket);
      socket.addEventListener('open', () => resolve(client), { once: true });
      socket.addEventListener('error', () => reject(new Error('connect failed')), { once: true });
    });
  }

  static async join(url: string, room: string, name: string): Promise<TestClient> {
    const client = await TestClient.connect(url);
    client.send({ t: 'hello', room, name });
    await waitFor(() => client.world !== null || client.errors.length > 0 || client.closed);
    return client;
  }

  send(message: ClientMessage | { t: string; [key: string]: unknown }): void {
    this.socket.send(JSON.stringify(message));
  }

  sendRaw(raw: string): void {
    this.socket.send(raw);
  }

  close(): void {
    this.socket.close();
  }

  private onMessage(raw: string): void {
    const message = parseServerMessage(raw);
    if (!message) return;
    this.messages.push(message);
    switch (message.t) {
      case 'welcome': {
        this.playerId = message.you;
        this.hashInterval = message.hashInterval;
        const world = createWorld(message.width, message.height, message.seed);
        world.cells = decodeCells(message.cells, world.cells.length);
        world.tick = message.tick;
        this.world = world;
        break;
      }
      case 'snapshot': {
        if (!this.world) break;
        this.world.cells = decodeCells(message.cells, this.world.cells.length);
        this.world.tick = message.tick;
        this.resyncs += 1;
        break;
      }
      case 'tick': {
        const world = this.world;
        if (!world) break;
        if (message.n !== world.tick) {
          this.gaps += 1;
          break;
        }
        advanceTick(
          world,
          message.brushes.map(([material, radius, x, y]): Brush => ({ material, radius, x, y })),
        );
        if (this.autoHash && world.tick % this.hashInterval === 0) {
          this.hashesSent += 1;
          this.send({ t: 'hash', tick: world.tick, hash: hashCells(world.cells) });
        }
        break;
      }
      case 'error':
        this.errors.push(message.code);
        break;
      default:
        break;
    }
  }
}

export async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
