import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { buildSceneData, closestPoints } from './sceneData';
import { addJoint, addPart, createProject } from '../model/project';
import { contextFor, JOINT_SPECS } from '../model/joints';
import type { Project } from '../model/types';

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
