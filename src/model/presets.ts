import type { PartType } from './types';

export interface Preset {
  id: string;
  label: string;
  group: 'Dimensional lumber' | 'Boards (1x)' | 'Construction timber' | 'Planed boards' | 'Sheet goods';
  /** which stock list it's offered in: US nominal sizes in inches, metric sizes in mm, sheets in both */
  system?: 'imperial' | 'metric';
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
  { id: '2x2', label: '2x2', group: 'Dimensional lumber', system: 'imperial', partType: 'board', thickness: 38, width: 38, length: 914.4, material: 'pine' },
  { id: '2x3', label: '2x3', group: 'Dimensional lumber', system: 'imperial', partType: 'board', thickness: 38, width: 64, length: 914.4, material: 'pine' },
  { id: '2x4', label: '2x4', group: 'Dimensional lumber', system: 'imperial', partType: 'board', thickness: 38, width: 89, length: 914.4, material: 'pine' },
  { id: '2x6', label: '2x6', group: 'Dimensional lumber', system: 'imperial', partType: 'board', thickness: 38, width: 140, length: 914.4, material: 'pine' },
  { id: '2x8', label: '2x8', group: 'Dimensional lumber', system: 'imperial', partType: 'board', thickness: 38, width: 184, length: 914.4, material: 'pine' },
  { id: '4x4', label: '4x4', group: 'Dimensional lumber', system: 'imperial', partType: 'board', thickness: 89, width: 89, length: 914.4, material: 'pine' },
  { id: '1x2', label: '1x2', group: 'Boards (1x)', system: 'imperial', partType: 'board', thickness: 19, width: 38, length: 609.6, material: 'pine' },
  { id: '1x3', label: '1x3', group: 'Boards (1x)', system: 'imperial', partType: 'board', thickness: 19, width: 64, length: 609.6, material: 'pine' },
  { id: '1x4', label: '1x4', group: 'Boards (1x)', system: 'imperial', partType: 'board', thickness: 19, width: 89, length: 609.6, material: 'pine' },
  { id: '1x6', label: '1x6', group: 'Boards (1x)', system: 'imperial', partType: 'board', thickness: 19, width: 140, length: 609.6, material: 'pine' },
  { id: '1x8', label: '1x8', group: 'Boards (1x)', system: 'imperial', partType: 'board', thickness: 19, width: 184, length: 609.6, material: 'pine' },
  { id: '1x12', label: '1x12', group: 'Boards (1x)', system: 'imperial', partType: 'board', thickness: 19, width: 286, length: 609.6, material: 'pine' },
  // metric (Europe, UK, Australia…): sold by actual planed size, labelled thickness × width
  ...([
    [45, 45],
    [45, 70],
    [45, 95],
    [45, 120],
    [45, 145],
    [45, 195],
    [70, 70],
    [95, 95],
  ] as const).map(([t, w]): Preset => ({ id: `m${t}x${w}`, label: `${t}×${w}`, group: 'Construction timber', system: 'metric', partType: 'board', thickness: t, width: w, length: 900, material: 'pine' })),
  ...([
    [18, 44],
    [18, 68],
    [18, 94],
    [18, 144],
    [18, 194],
    [21, 95],
    [27, 95],
  ] as const).map(([t, w]): Preset => ({ id: `m${t}x${w}`, label: `${t}×${w}`, group: 'Planed boards', system: 'metric', partType: 'board', thickness: t, width: w, length: 600, material: 'pine' })),
  { id: 'ply18', label: 'Plywood 18 mm (3/4")', group: 'Sheet goods', partType: 'panel', thickness: 18, width: 400, length: 600, material: 'plywood' },
  { id: 'ply12', label: 'Plywood 12 mm (1/2")', group: 'Sheet goods', partType: 'panel', thickness: 12, width: 400, length: 600, material: 'plywood' },
  { id: 'ply6', label: 'Plywood 6 mm (1/4")', group: 'Sheet goods', partType: 'panel', thickness: 6, width: 400, length: 600, material: 'plywood' },
  { id: 'mdf18', label: 'MDF 18 mm', group: 'Sheet goods', partType: 'panel', thickness: 18, width: 400, length: 600, material: 'mdf' },
];

/** The stock offered for the project's units: US nominal sizes for inches, metric sizes for mm. */
export function presetsFor(units: 'mm' | 'in'): Preset[] {
  const want = units === 'in' ? 'imperial' : 'metric';
  return PRESETS.filter((p) => !p.system || p.system === want);
}

/** A sheet's name in the project's units: "Plywood 18 mm" in mm, "Plywood 3/4"" in inches. */
export function sheetLabel(p: Preset, units: 'mm' | 'in'): string {
  const m = /^(.*?) [\d.]+ mm \((.+)\)$/.exec(p.label);
  if (!m) return p.label.split(' (')[0];
  return units === 'in' ? `${m[1]} ${m[2]}` : `${m[1]} ${p.label.match(/[\d.]+ mm/)![0]}`;
}

/** The stock the New part dialog starts on. */
export function defaultPresetId(units: 'mm' | 'in'): string {
  return units === 'in' ? '2x4' : 'm45x95';
}

/**
 * Each material is three flat tones (top / side / front faces) plus a hairline
 * edge colour — readable at any zoom, no textures to load (design: Foundations).
 */
export interface MaterialLook {
  label: string;
  top: string;
  side: string;
  front: string;
  edge: string;
}

export const MATERIALS: Record<string, MaterialLook> = {
  pine: { label: 'Pine', top: '#EBCB9C', side: '#D6AE76', front: '#BE8E57', edge: '#6E5434' },
  plywood: { label: 'Birch ply', top: '#EFDDBC', side: '#D9BF92', front: '#C4A473', edge: '#6E5434' },
  oak: { label: 'Oak', top: '#DDB985', side: '#C69C62', front: '#A9824C', edge: '#5E4528' },
  maple: { label: 'Maple', top: '#F2E2C4', side: '#DFC9A0', front: '#C9B080', edge: '#6E5A3A' },
  walnut: { label: 'Walnut', top: '#9A6B47', side: '#80573A', front: '#68462E', edge: '#3A2716' },
  mdf: { label: 'MDF', top: '#CDB08A', side: '#B89A74', front: '#A0835F', edge: '#5B4632' },
};
