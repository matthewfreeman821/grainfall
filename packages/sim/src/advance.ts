import { Material, isMaterial } from './materials';
import { STEPS_PER_TICK, type World } from './world';
import { stepWorld } from './step';

export interface Brush {
  material: number;
  radius: number;
  x: number;
  y: number;
}

export const MAX_BRUSH_RADIUS = 12;

/**
 * Painting only fills empty cells; erasing clears anything. Cells are visited in
 * a fixed order, and each is written independently, so order does not matter.
 */
export function applyBrush(world: World, brush: Brush): void {
  const { width, height, cells } = world;
  const { material, radius, x, y } = brush;
  if (!isMaterial(material)) return;
  const r2 = radius * radius;
  const yMin = Math.max(0, y - radius);
  const yMax = Math.min(height - 1, y + radius);
  const xMin = Math.max(0, x - radius);
  const xMax = Math.min(width - 1, x + radius);
  const erase = material === Material.Empty;

  for (let cy = yMin; cy <= yMax; cy++) {
    const dy = cy - y;
    for (let cx = xMin; cx <= xMax; cx++) {
      const dx = cx - x;
      if (dx * dx + dy * dy > r2) continue;
      const index = cy * width + cx;
      if (erase || cells[index] === Material.Empty) cells[index] = material;
    }
  }
}

/** The single entry point that moves a world forward by one protocol tick. */
export function advanceTick(world: World, brushes: readonly Brush[] = []): void {
  for (const brush of brushes) applyBrush(world, brush);
  const firstStep = world.tick * STEPS_PER_TICK;
  for (let s = 0; s < STEPS_PER_TICK; s++) stepWorld(world, firstStep + s);
  world.tick += 1;
}
