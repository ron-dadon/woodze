import type { PartType } from './types';

export interface Preset {
  id: string;
  label: string;
  group: 'Dimensional lumber' | 'Boards (1x)' | 'Sheet goods';
  partType: PartType;
  /** actual (not nominal) dimensions in mm */
  thickness: number;
  width: number;
  length: number;
  material: string;
}

/**
 * Nominal US lumber sizes with their *actual* dressed dimensions.
 * 2x4 is really 1.5" x 3.5" (38 x 89 mm).
 */
export const PRESETS: Preset[] = [
  { id: '2x2', label: '2x2', group: 'Dimensional lumber', partType: 'board', thickness: 38, width: 38, length: 900, material: 'pine' },
  { id: '2x3', label: '2x3', group: 'Dimensional lumber', partType: 'board', thickness: 38, width: 64, length: 900, material: 'pine' },
  { id: '2x4', label: '2x4', group: 'Dimensional lumber', partType: 'board', thickness: 38, width: 89, length: 900, material: 'pine' },
  { id: '2x6', label: '2x6', group: 'Dimensional lumber', partType: 'board', thickness: 38, width: 140, length: 900, material: 'pine' },
  { id: '2x8', label: '2x8', group: 'Dimensional lumber', partType: 'board', thickness: 38, width: 184, length: 900, material: 'pine' },
  { id: '4x4', label: '4x4', group: 'Dimensional lumber', partType: 'board', thickness: 89, width: 89, length: 900, material: 'pine' },
  { id: '1x2', label: '1x2', group: 'Boards (1x)', partType: 'board', thickness: 19, width: 38, length: 600, material: 'pine' },
  { id: '1x3', label: '1x3', group: 'Boards (1x)', partType: 'board', thickness: 19, width: 64, length: 600, material: 'pine' },
  { id: '1x4', label: '1x4', group: 'Boards (1x)', partType: 'board', thickness: 19, width: 89, length: 600, material: 'pine' },
  { id: '1x6', label: '1x6', group: 'Boards (1x)', partType: 'board', thickness: 19, width: 140, length: 600, material: 'pine' },
  { id: '1x8', label: '1x8', group: 'Boards (1x)', partType: 'board', thickness: 19, width: 184, length: 600, material: 'pine' },
  { id: '1x12', label: '1x12', group: 'Boards (1x)', partType: 'board', thickness: 19, width: 286, length: 600, material: 'pine' },
  { id: 'ply18', label: 'Plywood 18 mm (3/4")', group: 'Sheet goods', partType: 'panel', thickness: 18, width: 400, length: 600, material: 'plywood' },
  { id: 'ply12', label: 'Plywood 12 mm (1/2")', group: 'Sheet goods', partType: 'panel', thickness: 12, width: 400, length: 600, material: 'plywood' },
  { id: 'ply6', label: 'Plywood 6 mm (1/4")', group: 'Sheet goods', partType: 'panel', thickness: 6, width: 400, length: 600, material: 'plywood' },
  { id: 'mdf18', label: 'MDF 18 mm', group: 'Sheet goods', partType: 'panel', thickness: 18, width: 400, length: 600, material: 'mdf' },
];

export const MATERIALS: Record<string, { label: string; color: string; endColor: string }> = {
  pine: { label: 'Pine', color: '#e2c08d', endColor: '#c9a46b' },
  oak: { label: 'Oak', color: '#c8a165', endColor: '#a9834a' },
  walnut: { label: 'Walnut', color: '#7a5233', endColor: '#5e3e25' },
  maple: { label: 'Maple', color: '#ecd9b4', endColor: '#d6bf93' },
  plywood: { label: 'Plywood', color: '#e8cf9e', endColor: '#c6a26a' },
  mdf: { label: 'MDF', color: '#b99a74', endColor: '#a3845f' },
};
