import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import { JOINT_SPECS, makeContext } from './joints';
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
    const pts = fasteners('screws', { count: 4, rows: 2, stagger: true });
    expect(pts).toHaveLength(4);
    const xs = [...new Set(pts.map((p) => p[0]))].sort((m, n) => m - n);
    expect(xs).toHaveLength(4); // each position used once
    const zs = [...new Set(pts.map((p) => p[1]))].sort((m, n) => m - n);
    const rowOf = (p: number[]) => zs.indexOf(p[1]);
    for (const p of pts) expect(xs.indexOf(p[0]) % 2).toBe(rowOf(p) % 2);
  });

  it('more rows repeat the pattern on odd / even rows', () => {
    const pts = fasteners('nails', { count: 5, rows: 4, stagger: true });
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
    expect(fasteners('dowels', { count: 4, rows: 2, stagger: true })).toHaveLength(8);
  });
});
