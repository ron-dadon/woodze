import { describe, expect, it } from 'vitest';
import { addJoint, addPart, createProject, snapInstancesToFloor } from './project';
import { flattenLeaves, leafAABB } from './geometry';
import type { Project } from './types';

const board = { name: 'Board', partType: 'board', length: 400, width: 90, thickness: 20, material: 'pine' } as never;

const bottom = (p: Project, id: string) =>
  Math.min(...flattenLeaves(p, p.rootId).filter((l) => l.path[0] === id).map((l) => leafAABB(l).min[1]));

describe('snapInstancesToFloor', () => {
  it('moves floating and sunken parts so their bottom face is at y = 0', () => {
    let p = createProject();
    const a = addPart(p, p.rootId, board, [0, 300, 0]);
    const b = addPart(a.project, a.project.rootId, board, [0, -50, 500]);
    p = snapInstancesToFloor(b.project, p.rootId, [a.instanceId, b.instanceId]);
    expect(bottom(p, a.instanceId)).toBeCloseTo(0);
    expect(bottom(p, b.instanceId)).toBeCloseTo(0);
  });

  it('leaves a part already on the floor unchanged', () => {
    const p = createProject();
    const a = addPart(p, p.rootId, board, [0, 10, 0]);
    expect(snapInstancesToFloor(a.project, p.rootId, [a.instanceId])).toBe(a.project);
  });

  it('moves joined parts together, keeping the joint intact', () => {
    let p = createProject();
    const a = addPart(p, p.rootId, board, [0, 210, 0]);
    const b = addPart(a.project, p.rootId, board, [0, 230, 0]);
    p = b.project;
    p = addJoint(p, p.rootId, 'butt' as never, { path: [a.instanceId] } as never, { path: [b.instanceId] } as never, {} as never).project;
    const gap = bottom(p, b.instanceId) - bottom(p, a.instanceId);
    p = snapInstancesToFloor(p, p.rootId, [b.instanceId]);
    expect(bottom(p, a.instanceId)).toBeCloseTo(0);
    expect(bottom(p, b.instanceId) - bottom(p, a.instanceId)).toBeCloseTo(gap);
  });
});
