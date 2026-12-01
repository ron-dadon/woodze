import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import { JOINT_SPECS, makeContext, suggestedJointType } from './joints';
import { recallJoin, recallParams, rememberJoin } from './joinMemory';
import type { PartDef } from './types';

const board = (id: string, length: number, width: number, thickness: number): PartDef =>
  ({ kind: 'part', id, name: id, partType: 'board', length, width, thickness, material: 'pine' }) as PartDef;

/** A board lying flat on another (screws are suggested). */
function flat(length = 400, width = 200) {
  return makeContext(board('a', length, width, 18), new Matrix4().makeTranslation(0, 18, 0), board('b', length, width, 18), new Matrix4());
}

describe('join memory', () => {
  it('keeps only what was changed from the suggestion', () => {
    const ctx = flat();
    const sug = JOINT_SPECS.screws.defaults(ctx);
    const mem = rememberJoin(null, 'screws', { ...sug, rows: 3, stagger: true }, sug);
    expect(mem.type).toBe('screws');
    expect(mem.changed.screws).toEqual({ rows: 3, stagger: true });
  });

  it('next join: same method, fresh suggestions for its parts, changes on top', () => {
    const first = flat(400);
    const sug = JOINT_SPECS.nails.defaults(first);
    const mem = rememberJoin(null, 'nails', { ...sug, diameter: 2, rows: 2 }, sug);
    const next = flat(900); // longer: a different suggested count
    const r = recallJoin(mem, next);
    expect(r.type).toBe('nails');
    expect(r.params.count).toBe(JOINT_SPECS.nails.defaults(next).count);
    expect(r.params).toMatchObject({ diameter: 2, rows: 2 });
  });

  it('falls back to the suggestion when the last method does not apply', () => {
    const ctx = flat();
    const mem = { type: 'mortise' as const, changed: {} };
    expect(JOINT_SPECS.mortise.applicable(ctx)).not.toBeNull();
    expect(recallJoin(mem, ctx).type).toBe(suggestedJointType(ctx));
  });

  it('a remembered length that would not bite here falls back to the suggested length', () => {
    const ctx = flat();
    const mem = { type: 'screws' as const, changed: { screws: { length: 10, stagger: true } } };
    const p = recallParams(mem, 'screws', ctx);
    expect(p.length).toBe(JOINT_SPECS.screws.defaults(ctx).length);
    expect(p.stagger).toBe(true);
  });

  it('no memory: plain suggestion', () => {
    const ctx = flat();
    expect(recallJoin(null, ctx)).toEqual({ type: suggestedJointType(ctx), params: JOINT_SPECS[suggestedJointType(ctx)].defaults(ctx) });
  });
});
