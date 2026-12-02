import { describe, expect, it } from 'vitest';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { addJoint, addPart, createProject } from './project';
import { boxesPenetrate, findOverlaps, findOverlapsDeep, overlappingInstances } from './overlaps';
import { buildExampleProject } from './example';
import { pairStatus } from '../ui/joinLogic';
import type { Project, Quat, Vec3 } from './types';

const board = { name: 'B', partType: 'board', length: 400, width: 89, thickness: 38, material: 'pine' } as never;
const at = (pos: Vec3, yawDeg = 0) =>
  new Matrix4().compose(new Vector3(...pos), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (yawDeg * Math.PI) / 180), new Vector3(1, 1, 1));
const yaw = (deg: number): Quat => {
  const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (deg * Math.PI) / 180);
  return [q.x, q.y, q.z, q.w];
};
const size: Vec3 = [400, 38, 89];

function two(posB: Vec3, rotB: Quat = [0, 0, 0, 1]): { p: Project; a: string; b: string } {
  let p = createProject();
  let r = addPart(p, p.rootId, board, [0, 19, 0]);
  p = r.project;
  const a = r.instanceId;
  r = addPart(p, p.rootId, board, posB, rotB);
  p = r.project;
  return { p, a, b: r.instanceId };
}

describe('boxesPenetrate', () => {
  it('face to face is not an overlap', () => {
    expect(boxesPenetrate(size, at([0, 0, 0]), size, at([0, 38, 0]))).toBe(false);
    expect(boxesPenetrate(size, at([0, 0, 0]), size, at([400, 0, 0]))).toBe(false);
  });
  it('apart is not an overlap', () => {
    expect(boxesPenetrate(size, at([0, 0, 0]), size, at([0, 0, 500]))).toBe(false);
  });
  it('sunk into each other is', () => {
    expect(boxesPenetrate(size, at([0, 0, 0]), size, at([0, 20, 0]))).toBe(true);
  });
  it('catches parts crossing at an angle', () => {
    expect(boxesPenetrate(size, at([0, 0, 0]), size, at([0, 0, 0], 30))).toBe(true);
  });
  it('an angled part whose bounding box overlaps but whose body does not is clear', () => {
    // two boards side by side, the second turned 45° and moved off the first's corner:
    // their axis-aligned boxes overlap, the boards themselves don't
    expect(boxesPenetrate([100, 10, 100], at([0, 0, 0]), [100, 10, 100], at([115, 0, 115], 45))).toBe(false);
  });
});

describe('findOverlaps', () => {
  it('reports two unjoined parts passing through each other', () => {
    const { p, a, b } = two([0, 19, 0], yaw(30));
    expect(findOverlaps(p, p.rootId)).toEqual([{ a: [a], b: [b] }]);
    expect(overlappingInstances(p, p.rootId, a)).toEqual([b]);
  });
  it('ignores parts joined to each other (a half lap crosses on purpose)', () => {
    const { p, a, b } = two([0, 19, 0], yaw(90));
    const joined = addJoint(p, p.rootId, 'halflap', { path: [a] }, { path: [b] }, {} as never).project;
    expect(findOverlaps(p, p.rootId)).toHaveLength(1);
    expect(findOverlaps(joined, joined.rootId)).toEqual([]);
  });
  it('the example stools are clean', () => {
    const p = buildExampleProject();
    expect(findOverlapsDeep(p, p.rootId)).toEqual([]);
  });
  it('finds a board pushed through a stool, at any angle', () => {
    let p = buildExampleProject();
    const r = addPart(p, p.rootId, { ...(board as object), length: 1000 } as never, [0, 200, 131], yaw(30));
    p = r.project;
    const hits = findOverlapsDeep(p, p.rootId);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.a[0] === r.instanceId || h.b[0] === r.instanceId)).toBe(true);
  });
});

describe('pairStatus', () => {
  it('touching, crossing, overlapping, apart, joined', () => {
    let t = two([0, 57, 0]);
    expect(pairStatus(t.p, t.p.rootId, t.a, t.b).state).toBe('touching');
    t = two([0, 19, 0], yaw(90));
    expect(pairStatus(t.p, t.p.rootId, t.a, t.b).state).toBe('crossing');
    t = two([0, 19, 0], yaw(30));
    expect(pairStatus(t.p, t.p.rootId, t.a, t.b).state).toBe('overlapping');
    t = two([0, 19, 500]);
    expect(pairStatus(t.p, t.p.rootId, t.a, t.b).state).toBe('apart');
    t = two([0, 57, 0]);
    const j = addJoint(t.p, t.p.rootId, 'screws', { path: [t.a] }, { path: [t.b] }, {} as never);
    const s = pairStatus(j.project, j.project.rootId, t.a, t.b);
    expect(s.state).toBe('joined');
    expect(s.jointIds).toEqual([j.jointId]);
  });
});
