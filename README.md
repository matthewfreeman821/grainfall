# grainfall

A falling-sand world that **every player simulates identically**. Paint sand, water and walls; the physics runs on your GPU with WebGPU compute shaders, and in multiplayer the server never sends the world — only the players' brush strokes. Every browser replays them through the same deterministic simulation and ends up with a bit-identical world.

**Live (solo mode):** https://matthewfreeman821.github.io/grainfall/

## Why it's interesting

- **Deterministic by construction.** The simulation is integer-only. Space is split into 2×2 blocks (a Margolus neighbourhood) that alternate their origin every step. Each block update permutes its four cells, so blocks never conflict (one GPU thread each) and matter is conserved. Randomness is a pure function of `(seed, step, block)`.
- **Two implementations, one result.** `packages/sim` is the CPU reference. `apps/web/src/gpu/sim.wgsl` is a line-for-line WebGPU port. A parity test runs both for hundreds of ticks and requires them to match cell for cell. Browsers without WebGPU fall back to the CPU reference.
- **Input-lockstep multiplayer.** A Fastify WebSocket server orders brush strokes into numbered tick batches. Clients replay `tick n → brushes` in order. That's a few hundred bytes per tick instead of a 64 K-cell world.
- **Desync detection and repair.** Every 30 ticks each client hashes its world and reports it; the server compares against its own authoritative copy and, on a mismatch, sends a compressed snapshot (RLE + base64) to resync that client.
- **A client that doesn't trust the server.** You type the server address yourself, so the client validates every incoming message (ranges, counts, sizes), refuses credentials in URLs, and blocks plain `ws://` to remote hosts from an `https` page.

```
 browser A ──brush──▶ ┌────────────────────┐ ──tick n {brushes}──▶ browser A ┐
                      │  Fastify + ws      │                                 ├─ same inputs,
 browser B ──brush──▶ │  orders inputs,    │ ──tick n {brushes}──▶ browser B ┘  same world
          ◀──hash───▶ │  verifies hashes   │ ──snapshot (only on mismatch)
                      └────────────────────┘
```

## Layout

| Path | What it is |
| --- | --- |
| `packages/sim` | Reference simulation: materials, Margolus step, hashing, snapshots, `advanceTick` |
| `packages/protocol` | Wire contract (zod schemas) and shared constants |
| `apps/server` | Authoritative room server (Fastify + `@fastify/websocket`) |
| `apps/web` | React + Vite client: WebGPU/CPU backends, lockstep engine, UI |

## Run it locally

Requires Node 22+ and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm dev:web      # http://localhost:5173 — solo mode works on its own
pnpm dev:server   # ws://localhost:8787 — only needed for multiplayer
```

Open the site in two tabs, press **Connect** in both with the same room name, and paint in one.

Other commands: `pnpm typecheck`, `pnpm test`, `pnpm build`.

## Hosting

- **The client** is static. The CI workflow in [`.github/workflows/ci.yml`](.github/workflows/ci.yml) typechecks, tests, builds, and deploys it to GitHub Pages on every push to `main`. Public repositories get Actions and Pages for free.
- **The server** needs a long-lived WebSocket process, which GitHub cannot host. Run it yourself:

  ```sh
  pnpm dev:server                              # localhost only (default)
  HOST=0.0.0.0 PORT=8787 pnpm --filter @grainfall/server start   # reachable from the network
  ```

  Browsers always send an `Origin` header, and the server only accepts pages it recognises. Allow the hosted client with a comma-separated list:

  ```sh
  ALLOWED_ORIGINS=https://matthewfreeman821.github.io pnpm --filter @grainfall/server start
  ```

  Local dev origins (`localhost:5173`, `127.0.0.1:5173`) and same-host pages are always allowed. A malformed value stops the server at startup rather than silently locking players out.

- **Using the hosted client with your server.** Chrome and Firefox let an `https` page talk to `ws://localhost`, so you can open the Pages site and connect to a server on your own machine. For other people to join you need a `wss://` address (any TLS-terminating tunnel or reverse proxy) — browsers block plain `ws://` to remote hosts from an `https` page, and the client will tell you so. Safari may refuse the `localhost` case too.

## Limitations (honest list)

- The server is demo-grade: no accounts, no persistence, and rate limits and caps rather than real abuse protection.
- There is no GPU device-lost recovery yet; reload the page if the GPU resets.
- Painting is pointer and keyboard only (no touch-specific handling).
- WebGPU availability varies by browser and platform. The CPU fallback is correct but slower.
- The GPU parity test needs a WebGPU adapter, so it skips itself on CI runners without a GPU. Run `pnpm --filter @grainfall/web test` on a machine with one to exercise it.

## Security notes

No secrets, keys or tokens are used or stored anywhere in this repository: the client keeps only the server address, room and display name in `localStorage`, and the server reads only `PORT`, `HOST` and `ALLOWED_ORIGINS`. Workflow actions are pinned to commit SHAs and CI runs with read-only permissions (Pages deployment gets `pages: write` only in the deploy job).
