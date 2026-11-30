export const Material = {
  Empty: 0,
  Water: 1,
  Sand: 2,
  Wall: 3,
} as const;

export type MaterialId = (typeof Material)[keyof typeof Material];

export const MATERIAL_COUNT = 4;

/** A material id doubles as its density; walls never move. */
export function isMovable(material: number): boolean {
  return material < Material.Wall;
}

export function isMaterial(value: number): value is MaterialId {
  return Number.isInteger(value) && value >= 0 && value < MATERIAL_COUNT;
}
