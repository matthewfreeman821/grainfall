import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { WORLD_HEIGHT, WORLD_WIDTH } from '@grainfall/protocol';
import type { Game, GameState } from './game/game';
import { toGrid, type Point } from './game/stroke';

interface StageProps {
  game: Game;
  state: GameState;
  radius: number;
}

const PAINT_KEYS = new Set([' ', 'Enter']);

export function Stage({ game, state, radius }: StageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const keyboardPoint = useRef<Point>([WORLD_WIDTH / 2, WORLD_HEIGHT / 2]);
  const lastRingPoint = useRef<Point | null>(null);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const detach = game.attach(stage);
    game.start();
    return detach;
  }, [game]);

  const placeRing = (point: Point | null) => {
    const ring = ringRef.current;
    if (!ring) return;
    lastRingPoint.current = point;
    if (!point) {
      ring.style.opacity = '0';
      return;
    }
    ring.style.opacity = '1';
    ring.style.left = `${((point[0] + 0.5) / WORLD_WIDTH) * 100}%`;
    ring.style.top = `${((point[1] + 0.5) / WORLD_HEIGHT) * 100}%`;
    ring.style.width = `${((radius * 2 + 1) / WORLD_WIDTH) * 100}%`;
    ring.style.height = `${((radius * 2 + 1) / WORLD_HEIGHT) * 100}%`;
  };

  // Keep the ring the right size when the brush changes without the pointer moving.
  useEffect(() => {
    if (lastRingPoint.current) placeRing(lastRingPoint.current);
  }, [radius]);

  const pointFromEvent = (event: PointerEvent<HTMLDivElement>): Point | null =>
    toGrid(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect(), WORLD_WIDTH, WORLD_HEIGHT);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const point = pointFromEvent(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    placeRing(point);
    game.pointerDown(point);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const point = pointFromEvent(event);
    if (!point) return;
    placeRing(point);
    game.pointerMove(point);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    game.pointerUp();
    if (event.pointerType !== 'mouse') placeRing(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 8 : 2;
    const moves: Record<string, Point> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      const [x, y] = keyboardPoint.current;
      const next: Point = [
        Math.min(WORLD_WIDTH - 1, Math.max(0, x + move[0])),
        Math.min(WORLD_HEIGHT - 1, Math.max(0, y + move[1])),
      ];
      keyboardPoint.current = next;
      placeRing(next);
      game.pointerMove(next);
    } else if (PAINT_KEYS.has(event.key) && !event.repeat) {
      event.preventDefault();
      game.pointerDown(keyboardPoint.current);
    }
  };

  const onKeyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    if (PAINT_KEYS.has(event.key)) game.pointerUp();
  };

  const others = state.cursors.filter((cursor) => cursor.id !== state.you);

  return (
    <div
      ref={stageRef}
      className="stage"
      tabIndex={0}
      role="group"
      aria-label="Falling-sand world. Drag to paint, or use the arrow keys to move the brush and Space to paint."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse' && !event.buttons) placeRing(null);
      }}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onFocus={() => placeRing(keyboardPoint.current)}
      onBlur={() => {
        game.pointerUp();
        placeRing(null);
      }}
    >
      <div ref={ringRef} className="brush-ring" aria-hidden="true" />
      {others.map((cursor) => {
        const player = state.players.find((candidate) => candidate.id === cursor.id);
        const hue = player?.hue ?? 0;
        return (
          <div
            key={cursor.id}
            className="remote-cursor"
            aria-hidden="true"
            style={{
              left: `${((cursor.x + 0.5) / WORLD_WIDTH) * 100}%`,
              top: `${((cursor.y + 0.5) / WORLD_HEIGHT) * 100}%`,
              width: `${((cursor.r * 2 + 1) / WORLD_WIDTH) * 100}%`,
              height: `${((cursor.r * 2 + 1) / WORLD_HEIGHT) * 100}%`,
              borderColor: `hsl(${hue} 85% 65%)`,
              color: `hsl(${hue} 85% 70%)`,
            }}
          >
            <span className="remote-cursor-name">{player?.name ?? 'Player'}</span>
          </div>
        );
      })}
    </div>
  );
}
