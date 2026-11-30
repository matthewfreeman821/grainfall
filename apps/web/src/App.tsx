import { useEffect, useState, useSyncExternalStore } from 'react';
import { MAX_BRUSH_RADIUS, Material } from '@grainfall/sim';
import { HASH_INTERVAL_TICKS } from '@grainfall/protocol';
import { Game, type GameState } from './game/game';
import { MATERIALS, MIN_RADIUS } from './materials';
import { Sidebar } from './Sidebar';
import { Stage } from './Stage';

type Loaded = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; game: Game };

function useGame(): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    let created: Game | null = null;
    const preferred = new URLSearchParams(window.location.search).get('backend') === 'cpu' ? 'cpu' : undefined;

    Game.create(preferred).then(
      (game) => {
        if (cancelled) return game.destroy();
        created = game;
        setLoaded({ status: 'ready', game });
      },
      (error: unknown) => {
        if (!cancelled) setLoaded({ status: 'error', message: error instanceof Error ? error.message : String(error) });
      },
    );

    return () => {
      cancelled = true;
      created?.destroy();
    };
  }, []);

  return loaded;
}

const noopSubscribe = () => () => undefined;
const nothing = () => null;

function useGameState(game: Game | null): GameState | null {
  return useSyncExternalStore(game ? game.subscribe : noopSubscribe, game ? game.getState : nothing);
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function App() {
  const loaded = useGame();
  const game = loaded.status === 'ready' ? loaded.game : null;
  const state = useGameState(game);
  const [material, setMaterial] = useState<number>(Material.Sand);
  const [radius, setRadius] = useState(4);

  useEffect(() => game?.setBrush({ material, radius }), [game, material, radius]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      const byKey = MATERIALS.find((option) => option.key === event.key);
      if (byKey) setMaterial(byKey.id);
      else if (event.key === '[') setRadius((r) => Math.max(MIN_RADIUS, r - 1));
      else if (event.key === ']') setRadius((r) => Math.min(MAX_BRUSH_RADIUS, r + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <h1>grainfall</h1>
          <p>A falling-sand world that every player simulates identically.</p>
        </div>
        {state && <StatusPills state={state} />}
      </header>

      <main className="layout">
        <section className="stage-column" aria-label="World">
          {loaded.status === 'ready' && state ? (
            <>
              <Stage game={loaded.game} state={state} radius={radius} />
              <Readout state={state} />
              <p className="hint centered">
                Drag to paint · arrow keys + Space also work · <kbd>1</kbd>–<kbd>4</kbd> pick a material ·{' '}
                <kbd>[</kbd> <kbd>]</kbd> resize
              </p>
            </>
          ) : (
            <div className="stage stage-message" role={loaded.status === 'error' ? 'alert' : 'status'}>
              {loaded.status === 'error'
                ? `Could not start the simulation: ${loaded.message}`
                : 'Starting the simulation…'}
            </div>
          )}
        </section>

        {game && state && (
          <Sidebar
            game={game}
            state={state}
            material={material}
            radius={radius}
            onMaterial={setMaterial}
            onRadius={setRadius}
          />
        )}
      </main>
    </div>
  );
}

function StatusPills({ state }: { state: GameState }) {
  const gpu = state.backendKind === 'webgpu';
  const connection =
    state.mode === 'solo'
      ? { label: 'Solo', tone: 'neutral' }
      : state.connection === 'online'
        ? { label: `Online · ${state.players.length} here`, tone: 'good' }
        : state.connection === 'connecting'
          ? { label: 'Connecting…', tone: 'warn' }
          : { label: 'Disconnected', tone: 'bad' };

  return (
    <div className="pills" role="status" aria-live="polite">
      <span
        className={`pill ${gpu ? 'good' : 'warn'}`}
        title={
          gpu
            ? 'The simulation runs on your GPU with WebGPU compute shaders.'
            : 'WebGPU is not available here, so the identical CPU reference simulation is running instead.'
        }
      >
        {gpu ? 'WebGPU' : 'CPU fallback'}
      </span>
      <span className={`pill ${connection.tone}`}>{connection.label}</span>
    </div>
  );
}

function Readout({ state }: { state: GameState }) {
  const hash = state.hash ? state.hash.value.toString(16).padStart(8, '0') : '—';
  return (
    <dl className="readout">
      <div>
        <dt>tick</dt>
        <dd>{state.tick.toLocaleString()}</dd>
      </div>
      <div title={`Computed every ${HASH_INTERVAL_TICKS} ticks. In multiplayer the server compares it with its own.`}>
        <dt>state hash{state.hash ? ` @ ${state.hash.tick.toLocaleString()}` : ''}</dt>
        <dd className="mono">{hash}</dd>
      </div>
      {state.mode === 'online' && (
        <div title="How many times the server had to send a fresh copy of the world after a mismatch.">
          <dt>resyncs</dt>
          <dd>{state.resyncs}</dd>
        </div>
      )}
    </dl>
  );
}
