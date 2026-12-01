import { describe, expect, it } from 'vitest';
import { FASTENER_CATALOG, fastenersFor, fastenerTypeFor, matchFastener, userSettingsSchema, type CatalogFastener } from './fasteners';

describe('fastener library', () => {
  it('has stock sizes for every fastener joint', () => {
    for (const j of ['screws', 'nails', 'dowels', 'pocket']) expect(fastenersFor(fastenerTypeFor(j)!, []).length).toBeGreaterThan(3);
    expect(fastenerTypeFor('mortise')).toBeNull();
    expect(new Set(FASTENER_CATALOG.map((f) => f.id)).size).toBe(FASTENER_CATALOG.length); // ids unique
  });

  it('lists your own first, then stock sizes shortest first', () => {
    const mine: CatalogFastener = { id: 'my:1', type: 'screw', name: 'Spax', diameter: 4, length: 45, custom: true };
    const list = fastenersFor('screw', [mine]);
    expect(list[0]).toBe(mine);
    const lens = list.slice(1).map((f) => f.length);
    expect(lens).toEqual([...lens].sort((a, b) => a - b));
  });

  it('matches the joint’s current size', () => {
    const list = fastenersFor('screw', []);
    expect(matchFastener(list, 4, 40)?.name).toBe('Wood screw 4 × 40');
    expect(matchFastener(list, 4.2, 31.8)?.name).toBe('#8 × 1¼"');
    expect(matchFastener(list, 4.1, 40)).toBeNull();
    expect(matchFastener(list, undefined, 40)).toBeNull();
  });

  it('validates stored settings', () => {
    expect(userSettingsSchema.parse({})).toEqual({ fasteners: [] });
    expect(userSettingsSchema.safeParse({ fasteners: [{ id: 'x', type: 'bolt', name: 'B', diameter: 6, length: 40 }] }).success).toBe(false);
  });
});
