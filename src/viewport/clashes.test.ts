import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import { buildSceneData, closestPoints, findCutClashes, findFastenerClashes, segmentBoxEntry, type RenderFastener, type RenderLeaf } from './sceneData';
import { addJoint, addPart, createProject } from '../model/project';
import { contextFor, JOINT_SPECS } from '../model/joints';
import type { Project, Vec3 } from '../model/types';

const board = { name: '2x4', partType: 'board', length: 600, width: 89, thickness: 38, material: 'pine' } as never;

/** screw `outer` into `inner` with the default screw layout */
function screw(p: Project, outer: string, inner: string): Project {
  const ctx = contextFor(p, p.rootId, { path: [outer] }, { path: [inner] })!;
  return addJoint(p, p.rootId, 'screws', { path: [outer] }, { path: [inner] }, JOINT_SPECS.screws.defaults(ctx)).project;
}

function stack(): { p: Project; a: string; b: string; c: string } {
  let p = createProject();
  const ids: string[] = [];
  for (const y of [19, 57, 95]) {
    const r = addPart(p, p.rootId, board, [0, y, 0]);
    p = r.project;
    ids.push(r.instanceId);
  }
  return { p, a: ids[0], b: ids[1], c: ids[2] };
}

/** a nail from `start` to `end` (world coordinates), 2.5 mm thick */
const rod = (key: string, start: Vec3, end: Vec3): RenderFastener =>
  ({ key, fastener: { kind: 'nail', start, end, diameter: 2.5, length: 50 }, world: new Matrix4(), jointId: key, parts: [] }) as unknown as RenderFastener;

describe('fastener clash shape: flat-ended rods', () => {
  it('nails meeting head to head on a shared face (two boxes side by side) do not clash', () => {
    expect(findFastenerClashes([rod('a', [0, 0, 0], [-50, 0, 0]), rod('b', [0, 0, 0], [50, 0, 0])])).toEqual([]);
    // slightly off line, still only the heads touching
    expect(findFastenerClashes([rod('a', [0, 0, 0], [-50, 0, 0]), rod('b', [0, 1, 0], [50, 1, 0])])).toEqual([]);
  });
  it('a nail driven into another one in line clashes', () => {
    expect(findFastenerClashes([rod('a', [0, 0, 0], [-50, 0, 0]), rod('b', [-10, 0, 0], [40, 0, 0])])).toHaveLength(1);
  });
  it('nails crossing square clash, also at the very tip', () => {
    expect(findFastenerClashes([rod('a', [0, 0, 0], [50, 0, 0]), rod('b', [25, -20, 0], [25, 20, 0])])).toHaveLength(1);
    expect(findFastenerClashes([rod('a', [0, 0, 0], [50, 0, 0]), rod('b', [50.5, -20, 0], [50.5, 20, 0])])).toHaveLength(1);
  });
  it('a nail passing clear of the other one tip does not clash', () => {
    expect(findFastenerClashes([rod('a', [0, 0, 0], [50, 0, 0]), rod('b', [53, -20, 0], [53, 20, 0])])).toEqual([]);
  });
});

describe('fastener clashes', () => {
  it('closest points of two crossing segments', () => {
    const [a, b] = closestPoints(new Vector3(-10, 0, 0), new Vector3(10, 0, 0), new Vector3(0, 5, -10), new Vector3(0, 5, 10));
    expect(a.toArray()).toEqual([0, 0, 0]);
    expect(b.toArray()).toEqual([0, 5, 0]);
  });

  it('one screwed joint has no clashes', () => {
    const { p, a, b } = stack();
    const d = buildSceneData(screw(p, a, b), [], null);
    expect(d.fasteners.length).toBeGreaterThan(0);
    expect(d.clashes).toEqual([]);
  });

  it('screws driven into the middle board from both sides hit each other', () => {
    const { p, a, b, c } = stack();
    // bottom board screwed up into the middle one, top board screwed down into it,
    // same layout → the tips overlap inside the 38 mm middle board
    const q = screw(screw(p, a, b), c, b);
    const d = buildSceneData(q, [], null);
    expect(d.clashes.length).toBeGreaterThan(0);
    const [j1, j2] = d.joints;
    expect(j1.clashes).toBeGreaterThan(0);
    expect(j2.clashes).toBeGreaterThan(0);
    expect(d.clashes.every((x) => x.jointA !== x.jointB)).toBe(true);
    expect(d.fasteners.filter((f) => f.clash).length).toBe(j1.clashes + j2.clashes);
  });

  it('short enough screws from both sides do not clash', () => {
    const { p, a, b, c } = stack();
    const ctx = (o: string) => contextFor(p, p.rootId, { path: [o] }, { path: [b] })!;
    let q = addJoint(p, p.rootId, 'screws', { path: [a] }, { path: [b] }, { ...JOINT_SPECS.screws.defaults(ctx(a)), length: 50 }).project;
    q = addJoint(q, q.rootId, 'screws', { path: [c] }, { path: [b] }, { ...JOINT_SPECS.screws.defaults(ctx(c)), length: 50 }).project;
    expect(buildSceneData(q, [], null).clashes).toEqual([]);
  });
});

describe('fasteners through joinery cuts', () => {
  const leaf = (key: string, cutJoint: string, parts: [string, string]): RenderLeaf => ({
    key,
    path: [key],
    def: { kind: 'part', id: 'p', name: 'Leg', partType: 'board', length: 600, width: 38, thickness: 38, material: 'pine' } as never,
    world: new Matrix4(),
    // a mortise 40 x 20 x 10 around the origin
    cuts: [{ min: [-20, -10, -5], max: [20, 10, 5] }],
    adds: [],
    target: key,
    cutOwners: [{ jointId: cutJoint, parts }],
  });
  const screwAt = (x: number, jointId: string, parts: [string, string]): RenderFastener => ({
    key: `${jointId}:${x}`,
    fastener: { kind: 'screw', start: [x, 50, 0], end: [x, -50, 0], diameter: 4, length: 100 },
    world: new Matrix4(),
    jointId,
    parts,
  });

  it('flags a screw of another joint running through a mortise', () => {
    const c = findCutClashes([screwAt(0, 'screws1', ['shelf', 'leg'])], [leaf('leg', 'mt1', ['leg', 'rail'])]);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ kind: 'cut', jointA: 'screws1', jointB: 'mt1', b: 'leg' });
    expect(c[0].point[1]).toBeCloseTo(11.9, 6); // the rod (r 2, less 0.1 tolerance) touches the top of the mortise
  });
  it('ignores a screw that misses the cut (radius counted)', () => {
    expect(findCutClashes([screwAt(23, 's', ['shelf', 'leg'])], [leaf('leg', 'mt1', ['leg', 'rail'])])).toHaveLength(0);
    expect(findCutClashes([screwAt(21.5, 's', ['shelf', 'leg'])], [leaf('leg', 'mt1', ['leg', 'rail'])])).toHaveLength(1);
  });
  it('allows a pin / screw through the joint between the same two parts', () => {
    expect(findCutClashes([screwAt(0, 'pin', ['rail', 'leg'])], [leaf('leg', 'mt1', ['leg', 'rail'])])).toHaveLength(0);
  });
  it('segment / box entry', () => {
    const box = { min: [0, 0, 0] as Vec3, max: [10, 10, 10] as Vec3 };
    expect(segmentBoxEntry(new Vector3(-10, 5, 5), new Vector3(10, 5, 5), box, 0)).toBeCloseTo(0.5, 6);
    expect(segmentBoxEntry(new Vector3(-10, 20, 5), new Vector3(10, 20, 5), box, 0)).toBeNull();
  });
});
