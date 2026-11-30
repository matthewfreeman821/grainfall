import { Material } from '@grainfall/sim';

export interface MaterialOption {
  id: number;
  name: string;
  key: string;
  swatch: string;
}

export const MATERIALS: readonly MaterialOption[] = [
  { id: Material.Sand, name: 'Sand', key: '1', swatch: '#dbb059' },
  { id: Material.Water, name: 'Water', key: '2', swatch: '#2a6fe0' },
  { id: Material.Wall, name: 'Wall', key: '3', swatch: '#656a75' },
  { id: Material.Empty, name: 'Eraser', key: '4', swatch: 'transparent' },
];

export const MIN_RADIUS = 1;
