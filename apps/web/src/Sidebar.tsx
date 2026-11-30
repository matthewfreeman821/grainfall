import { useState, type FormEvent } from 'react';
import { MAX_NAME_LENGTH, ROOM_ID_PATTERN } from '@grainfall/protocol';
import { MAX_BRUSH_RADIUS } from '@grainfall/sim';
import type { ConnectOptions, Game, GameState } from './game/game';
import { MATERIALS, MIN_RADIUS } from './materials';
import { resolveServerUrl } from './net/serverUrl';
import { loadSetting, saveSetting } from './storage';

interface SidebarProps {
  game: Game;
  state: GameState;
  material: number;
  radius: number;
  onMaterial(material: number): void;
  onRadius(radius: number): void;
}

const DEFAULT_SERVER = 'localhost:8787';

function initialRoom(): string {
  const fromUrl = new URLSearchParams(window.location.search).get('room');
  if (fromUrl && ROOM_ID_PATTERN.test(fromUrl)) return fromUrl;
  return loadSetting('room', 'sandbox');
}

function initialName(): string {
  const saved = loadSetting('name', '');
  if (saved) return saved;
  return `Grain-${Math.floor(1000 + Math.random() * 9000)}`;
}

export function Sidebar({ game, state, material, radius, onMaterial, onRadius }: SidebarProps) {
  const [server, setServer] = useState(() => loadSetting('server', DEFAULT_SERVER));
  const [room, setRoom] = useState(initialRoom);
  const [name, setName] = useState(initialName);
  const [formError, setFormError] = useState<string | null>(null);

  const connecting = state.mode === 'online' && state.connection === 'connecting';
  const connected = state.mode === 'online' && state.connection === 'online';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const url = resolveServerUrl(server, window.location);
    if (!url.ok) return setFormError(url.error);
    const trimmedRoom = room.trim().toLowerCase();
    if (!ROOM_ID_PATTERN.test(trimmedRoom)) {
      return setFormError('Room names use lowercase letters, numbers and dashes (up to 32 characters).');
    }
    const trimmedName = name.trim();
    if (trimmedName.length === 0) return setFormError('Pick a name so others can see who is painting.');

    setFormError(null);
    saveSetting('server', server.trim());
    saveSetting('room', trimmedRoom);
    saveSetting('name', trimmedName);
    setRoom(trimmedRoom);
    const options: ConnectOptions = { url: url.url, room: trimmedRoom, name: trimmedName };
    game.connect(options);
  };

  return (
    <aside className="panel" aria-label="Controls">
      <section aria-labelledby="materials-heading">
        <h2 id="materials-heading">Material</h2>
        <div className="materials">
          {MATERIALS.map((option) => (
            <button
              key={option.id}
              type="button"
              className="material"
              aria-pressed={material === option.id}
              onClick={() => onMaterial(option.id)}
            >
              <span
                className={option.id === 0 ? 'swatch swatch-eraser' : 'swatch'}
                style={{ background: option.swatch }}
                aria-hidden="true"
              />
              <span>{option.name}</span>
              <kbd aria-hidden="true">{option.key}</kbd>
            </button>
          ))}
        </div>
        <label className="slider">
          <span>
            Brush size <output>{radius}</output>
          </span>
          <input
            type="range"
            min={MIN_RADIUS}
            max={MAX_BRUSH_RADIUS}
            value={radius}
            onChange={(event) => onRadius(Number(event.target.value))}
          />
        </label>
      </section>

      <section aria-labelledby="play-heading">
        <h2 id="play-heading">Play</h2>
        {state.mode === 'solo' ? (
          <>
            <p className="note">Solo sandbox: everything runs in your browser. No server needed.</p>
            <button type="button" className="secondary" onClick={() => game.resetSolo()}>
              Clear sandbox
            </button>
          </>
        ) : (
          <p className="note">
            {connected
              ? `Connected to room “${state.room}”. Everyone here sees the same world.`
              : connecting
                ? 'Connecting…'
                : 'Not connected. The last picture stays on screen.'}
          </p>
        )}
        {state.notice && (
          <p className="alert" role="alert">
            {state.notice}
          </p>
        )}
        {state.mode === 'online' && (
          <button type="button" className="secondary" onClick={() => game.playSolo()}>
            Back to solo sandbox
          </button>
        )}
      </section>

      <section aria-labelledby="together-heading">
        <h2 id="together-heading">Play together</h2>
        <form onSubmit={submit} noValidate>
          <label>
            Server
            <input
              value={server}
              onChange={(event) => setServer(event.target.value)}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              disabled={connecting || connected}
              aria-describedby="server-help"
            />
          </label>
          <p id="server-help" className="hint">
            Multiplayer needs a grainfall server running somewhere (see the README). Your own computer works:{' '}
            <code>localhost:8787</code>.
          </p>
          <div className="row">
            <label>
              Room
              <input
                value={room}
                onChange={(event) => setRoom(event.target.value)}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                maxLength={32}
                disabled={connecting || connected}
              />
            </label>
            <label>
              Name
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={MAX_NAME_LENGTH}
                autoComplete="nickname"
                disabled={connecting || connected}
              />
            </label>
          </div>
          {formError && (
            <p className="alert" role="alert">
              {formError}
            </p>
          )}
          <button type="submit" disabled={connecting || connected}>
            {connecting ? 'Connecting…' : connected ? 'Connected' : state.mode === 'online' ? 'Reconnect' : 'Connect'}
          </button>
        </form>
      </section>

      {state.mode === 'online' && (
        <section aria-labelledby="players-heading">
          <h2 id="players-heading">In this room</h2>
          {state.players.length === 0 ? (
            <p className="note">Nobody yet.</p>
          ) : (
            <ul className="players">
              {state.players.map((player) => (
                <li key={player.id}>
                  <span className="dot" style={{ background: `hsl(${player.hue} 85% 65%)` }} aria-hidden="true" />
                  {player.name}
                  {player.id === state.you && <span className="you"> (you)</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </aside>
  );
}
