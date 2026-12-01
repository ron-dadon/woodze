import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import { JOINT_SPECS, makeContext, spacingNotes } from './joints';
import type { Contact } from './contacts';
import type { JointParams, PartDef } from './types';

const board = (id: string, length: number, width: number, thickness: number): PartDef =>
  ({ kind: 'part', id, name: id, partType: 'board', length, width, thickness, material: 'pine' }) as PartDef;

/** A 400×200×18 board screwed flat onto an identical one below it. */
function fasteners(type: 'screws' | 'nails' | 'dowels', params: JointParams) {
  const a = board('a', 400, 200, 18);
  const b = board('b', 400, 200, 18);
  const ctx = makeContext(a, new Matrix4().makeTranslation(0, 18, 0), b, new Matrix4());
  const spec = JOINT_SPECS[type];
  const res = spec.compute(ctx, { ...spec.defaults(ctx), inset: 25, positions: [], ...params });
  if (!res.ok) throw new Error(res.reason);
  // position along the joint (x) and across it (z) of each fastener
  return res.features.fasteners!.map((f) => [Math.round(f.start[0]), Math.round(f.start[2])]);
}

describe('staggered screws and nails', () => {
  it('without stagger, every row gets every position', () => {
    expect(fasteners('screws', { count: 4, rows: 2, stagger: false })).toHaveLength(8);
  });

  it('two rows alternate: row 1 takes 1st, 3rd…; row 2 takes 2nd, 4th…', () => {
    const pts = fasteners('screws', { count: 4, rows: 2, stagger: true, staggerEnds: false });
    expect(pts).toHaveLength(4);
    const xs = [...new Set(pts.map((p) => p[0]))].sort((m, n) => m - n);
    expect(xs).toHaveLength(4); // each position used once
    const zs = [...new Set(pts.map((p) => p[1]))].sort((m, n) => m - n);
    const rowOf = (p: number[]) => zs.indexOf(p[1]);
    for (const p of pts) expect(xs.indexOf(p[0]) % 2).toBe(rowOf(p) % 2);
  });

  it('first & last in every row: ends in both rows, the middle alternates', () => {
    const pts = fasteners('screws', { count: 5, rows: 2, stagger: true, staggerEnds: true });
    const xs = [...new Set(pts.map((p) => p[0]))].sort((m, n) => m - n);
    const zs = [...new Set(pts.map((p) => p[1]))].sort((m, n) => m - n);
    const row = (r: number) => pts.filter((p) => p[1] === zs[r]).map((p) => xs.indexOf(p[0])).sort();
    expect(row(0)).toEqual([0, 2, 4]); // 1st, 3rd, 5th (ends already alternate onto row 1)
    expect(row(1)).toEqual([0, 1, 3, 4]); // 1st and 5th added, 2nd and 4th staggered
    const six = fasteners('nails', { count: 6, rows: 2, stagger: true, staggerEnds: true });
    expect(six).toHaveLength(3 + 1 + 3 + 1); // ends ×2 rows + 2 middles each
  });

  it('shows the stagger toggles only when they matter', () => {
    const f = (k: string) => JOINT_SPECS.screws.fields.find((x) => x.key === k)!;
    expect(f('stagger').showIf!({ rows: 1 })).toBe(false);
    expect(f('stagger').showIf!({ rows: 2 })).toBe(true);
    expect(f('staggerEnds').showIf!({ rows: 2, stagger: false })).toBe(false);
    expect(f('staggerEnds').showIf!({ rows: 2, stagger: true })).toBe(true);
  });

  it('more rows repeat the pattern on odd / even rows', () => {
    const pts = fasteners('nails', { count: 5, rows: 4, stagger: true, staggerEnds: false });
    const xs = [...new Set(pts.map((p) => p[0]))].sort((m, n) => m - n);
    const zs = [...new Set(pts.map((p) => p[1]))].sort((m, n) => m - n);
    expect(zs).toHaveLength(4);
    // rows 1 and 3: positions 1, 3, 5 (3 each); rows 2 and 4: positions 2, 4 (2 each)
    expect(pts).toHaveLength(3 + 2 + 3 + 2);
    for (const p of pts) expect(xs.indexOf(p[0]) % 2).toBe(zs.indexOf(p[1]) % 2);
  });

  it('one row ignores stagger', () => {
    expect(fasteners('screws', { count: 4, rows: 1, stagger: true })).toHaveLength(4);
  });

  it('is offered for screws and nails only', () => {
    expect(JOINT_SPECS.screws.fields.some((f) => f.key === 'stagger')).toBe(true);
    expect(JOINT_SPECS.nails.fields.some((f) => f.key === 'stagger')).toBe(true);
    expect(JOINT_SPECS.dowels.fields.some((f) => f.key === 'stagger')).toBe(false);
    expect(fasteners('dowels', { count: 4, rows: 2, stagger: true, staggerEnds: false })).toHaveLength(8);
  });
});

describe('spacing notes', () => {
  // a 324 mm × 19 mm contact (stool top onto an apron's edge)
  const strip: Contact = { axis: 1, sign: 1, plane: 0, rect: { min: [0, 0, 0], max: [324, 0, 19] }, area: 324 * 19 };
  const fmt = (mm: number) => `${Math.round(mm * 10) / 10} mm`;
  const base = { count: 3, rows: 1, inset: 25, diameter: 4, positions: [] };

  it('says nothing when the inset is used as typed', () => {
    expect(spacingNotes(strip, base, fmt, 'screws')).toEqual([]);
  });

  it('two rows on a 19 mm face: says it does not fit and to use 1 row', () => {
    const [n, ...rest] = spacingNotes(strip, { ...base, rows: 2 }, fmt, 'screws');
    expect(rest).toEqual([]);
    expect(n.level).toBe('bad');
    expect(n.text).toContain('2 rows don’t fit on this 19 mm-wide face');
    expect(n.text).toContain('they are still only 9.5 mm apart');
    expect(n.text).toContain('12 mm (3 × the 4 mm diameter)');
    expect(n.text).toContain('Use 1 row.');
  });

  it('inset too big along the face: explains and gives the spacing used', () => {
    const [n] = spacingNotes(strip, { ...base, inset: 200 }, fmt, 'screws');
    expect(n.level).toBe('warn');
    expect(n.text).toBe(
      'Edge inset: a 200 mm edge inset on each side doesn’t fit on this 324 mm-long face. So the screws are spaced evenly instead: 54 mm from each end, 108 mm apart.',
    );
  });

  it('inset fits but crowds them: names the gap', () => {
    const [n] = spacingNotes(strip, { ...base, count: 3, inset: 155 }, fmt, 'screws');
    expect(n.level).toBe('warn');
    expect(n.text).toContain('would be only 7 mm apart; they need at least 12 mm');
  });

  it('too many along the face: says how many fit', () => {
    const [n] = spacingNotes(strip, { ...base, count: 30, diameter: 5 }, fmt, 'nails');
    expect(n.level).toBe('bad');
    expect(n.text).toContain('Use at most 21 nails.');
  });
});
