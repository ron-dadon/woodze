import { describe, expect, it } from 'vitest';
import { addJoint, addPart, createProject, jointGroup, rotateInstances, translateInstances } from './project';
import { getAssembly } from './geometry';
import { mateBlocked, mateOutcome } from '../ui/mateLogic';
import type { MateState, MatePick } from '../store/useStore';
import type { Project, Vec3 } from './types';

const board = { name: 'B', partType: 'board', length: 400, width: 89, thickness: 38, material: 'pine' } as never;

/** A and B joined (screws), C on its own */
function scene(): { p: Project; a: string; b: string; c: string } {
  let p = createProject();
  let r = addPart(p, p.rootId, board, [0, 19, 0]);
  p = r.project;
  const a = r.instanceId;
  r = addPart(p, p.rootId, board, [0, 57, 0]);
  p = r.project;
  const b = r.instanceId;
  r = addPart(p, p.rootId, board, [1000, 19, 0]);
  p = r.project;
  const c = r.instanceId;
  p = addJoint(p, p.rootId, 'screws', { path: [a] }, { path: [b] }, {} as never).project;
  return { p, a, b, c };
}
const pos = (p: Project, id: string) => getAssembly(p, p.rootId).children.find((x) => x.id === id)!.position;

describe('joined parts move together', () => {
  it('the group of a joined part includes its partners, not unrelated parts', () => {
    const { p, a, b, c } = scene();
    expect(jointGroup(p, p.rootId, [b]).sort()).toEqual([a, b].sort());
    expect(jointGroup(p, p.rootId, [c])).toEqual([c]);
  });
  it('moving the group keeps the joined parts in place relative to each other', () => {
    const { p, a, b, c } = scene();
    const q = translateInstances(p, p.rootId, jointGroup(p, p.rootId, [b]), [100, 0, 50]);
    expect(pos(q, a)).toEqual([100, 19, 50]);
    expect(pos(q, b)).toEqual([100, 57, 50]);
    expect(pos(q, c)).toEqual([1000, 19, 0]);
  });
  it('rotating the group turns both about the group centre', () => {
    const { p, a, b } = scene();
    const q = rotateInstances(p, p.rootId, jointGroup(p, p.rootId, [a]), 1, Math.PI / 2);
    const d = (pos(q, b) as Vec3).map((x, i) => x - pos(q, a)[i]);
    expect(d[0]).toBeCloseTo(0, 6);
    expect(d[1]).toBeCloseTo(38, 6);
    expect(d[2]).toBeCloseTo(0, 6);
  });
  it('a mate carries the joined partner along, and is blocked between joined parts', () => {
    const { p, a, b, c } = scene();
    const face = (target: string, point: Vec3, normal: Vec3): MatePick => ({ target, kind: 'face', point, normal, faceCenter: point, quad: [point, point, point, point] });
    // A's right end face (x=200) onto C's left end face (x=800): touch
    const mate: MateState = { pickKind: 'face', picks: [face(a, [200, 19, 0], [1, 0, 0]), face(c, [800, 19, 0], [-1, 0, 0])], type: 'touch', offset: 0, centre: false };
    const out = mateOutcome(p, p.rootId, mate)!;
    expect(pos(out.project, a)).toEqual([600, 19, 0]);
    expect(pos(out.project, b)).toEqual([600, 57, 0]);
    const blocked = { ...mate, picks: [mate.picks[0], face(b, [0, 76, 0], [0, 1, 0])] };
    expect(mateBlocked(p, p.rootId, blocked)).toBe(true);
    expect(mateOutcome(p, p.rootId, blocked)).toBeNull();
  });
});
