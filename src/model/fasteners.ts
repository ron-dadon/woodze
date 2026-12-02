/**
 * Fastener library (DESIGN.md "Fastener library"): common stock sizes per
 * kind, plus the user's own entries. Picking one in the join panel sets the
 * joint's diameter and length; those stay the joint's real settings, so a
 * project never depends on the library. Shared by app and Worker (no three.js).
 */
import { z } from 'zod';

export type FastenerType = 'screw' | 'nail' | 'dowel' | 'pocket';

export interface CatalogFastener {
  id: string;
  type: FastenerType;
  name: string;
  /** mm */
  diameter: number;
  /** mm */
  length: number;
  /** true: added by the user */
  custom?: boolean;
}

const inch = (v: number) => Math.round(v * 25.4 * 10) / 10;
const f = (type: FastenerType, name: string, diameter: number, length: number): CatalogFastener => ({
  id: `std:${type}:${diameter}x${length}`,
  type,
  name,
  diameter,
  length,
});

export const FASTENER_CATALOG: CatalogFastener[] = [
  // wood screws, metric
  ...[
    [3, 16],
    [3.5, 25],
    [3.5, 30],
    [4, 30],
    [4, 40],
    [4, 50],
    [4, 60],
    [4, 70],
    [4.5, 50],
    [4.5, 60],
    [4.5, 70],
    [5, 50],
    [5, 60],
    [5, 70],
    [5, 80],
    [6, 80],
    [6, 100],
    [6, 120],
  ].map(([d, l]) => f('screw', `Wood screw ${d} × ${l}`, d, l)),
  // wood screws, imperial gauge
  f('screw', '#6 × 1"', 3.5, inch(1)),
  f('screw', '#6 × 1¼"', 3.5, inch(1.25)),
  f('screw', '#8 × 1¼"', 4.2, inch(1.25)),
  f('screw', '#8 × 1½"', 4.2, inch(1.5)),
  f('screw', '#8 × 2"', 4.2, inch(2)),
  f('screw', '#8 × 2½"', 4.2, inch(2.5)),
  f('screw', '#10 × 3"', 4.8, inch(3)),
  // nails
  ...[15, 20, 25, 30, 40, 50].map((l) => f('nail', `Brad 18 ga × ${l}`, 1.2, l)),
  ...[32, 38, 50, 63].map((l) => f('nail', `Finish nail 16 ga × ${l}`, 1.6, l)),
  ...[50, 63].map((l) => f('nail', `Finish nail 15 ga × ${l}`, 1.8, l)),
  f('nail', 'Common nail 2.8 × 50', 2.8, 50),
  f('nail', 'Common nail 3.1 × 65', 3.1, 65),
  f('nail', 'Common nail 3.4 × 75', 3.4, 75),
  f('nail', 'Common nail 3.8 × 90', 3.8, 90),
  // dowels
  ...[
    [6, 30],
    [8, 30],
    [8, 40],
    [10, 40],
    [10, 50],
    [12, 60],
  ].map(([d, l]) => f('dowel', `Dowel ${d} × ${l}`, d, l)),
  // pocket-hole screws (#8 coarse)
  f('pocket', 'Pocket screw 1"', 4.2, inch(1)),
  f('pocket', 'Pocket screw 1¼"', 4.2, inch(1.25)),
  f('pocket', 'Pocket screw 1½"', 4.2, inch(1.5)),
  f('pocket', 'Pocket screw 2"', 4.2, inch(2)),
  f('pocket', 'Pocket screw 2½"', 4.2, inch(2.5)),
];

/** Joint method → the fastener type it uses (null: not a fastener joint). */
export function fastenerTypeFor(jointType: string): FastenerType | null {
  return jointType === 'screws' ? 'screw' : jointType === 'nails' ? 'nail' : jointType === 'dowels' ? 'dowel' : jointType === 'pocket' ? 'pocket' : null;
}

/** Library entries for a type: the user's own first, then stock sizes (shortest first). */
export function fastenersFor(type: FastenerType, custom: CatalogFastener[]): CatalogFastener[] {
  const byLen = (a: CatalogFastener, b: CatalogFastener) => a.length - b.length || a.diameter - b.diameter;
  return [...custom.filter((c) => c.type === type).sort(byLen), ...FASTENER_CATALOG.filter((c) => c.type === type).sort(byLen)];
}

/** The library entry matching a diameter / length (within 0.05 mm), if any. */
export function matchFastener(list: CatalogFastener[], diameter: unknown, length: unknown): CatalogFastener | null {
  if (typeof diameter !== 'number' || typeof length !== 'number') return null;
  return list.find((c) => Math.abs(c.diameter - diameter) < 0.05 && Math.abs(c.length - length) < 0.05) ?? null;
}

// ------------------------------------------------------------------ user settings (stored per account)

export const customFastenerSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.enum(['screw', 'nail', 'dowel', 'pocket']),
  name: z.string().trim().min(1).max(80),
  diameter: z.number().finite().positive().max(50),
  length: z.number().finite().positive().max(1000),
  custom: z.literal(true).optional(),
});

export const userSettingsSchema = z.object({
  fasteners: z.array(customFastenerSchema).max(200).default([]),
  /** units new projects start in (the last ones chosen) */
  units: z.enum(['mm', 'in']).optional(),
});

export type UserSettings = z.infer<typeof userSettingsSchema>;
