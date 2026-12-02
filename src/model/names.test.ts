import { describe, expect, it } from 'vitest';
import { buildExampleProject } from './example';
import { displayName, pathLabel } from './names';
import { getAssembly } from './geometry';
import { addPart, createProject } from './project';

describe('display names', () => {
  it('numbers copies that share a name, in order; unique names stay as they are', () => {
    const p = buildExampleProject();
    const root = getAssembly(p, p.rootId);
    expect(root.children.map((c) => displayName(p, p.rootId, c.id))).toEqual(['Stool #1', 'Stool #2']);
    const stool = getAssembly(p, root.children[0].defId);
    const names = stool.children.map((c) => displayName(p, stool.id, c.id));
    expect(names.filter((n) => n.startsWith('Leg'))).toEqual(['Leg 2x2 #1', 'Leg 2x2 #2', 'Leg 2x2 #3', 'Leg 2x2 #4']);
    expect(names).toContain('Top');
  });
  it('labels a path through components', () => {
    const p = buildExampleProject();
    const root = getAssembly(p, p.rootId);
    const stool = getAssembly(p, root.children[1].defId);
    expect(pathLabel(p, p.rootId, [root.children[1].id, stool.children[2].id])).toBe('Stool #2 › Leg 2x2 #3');
  });
  it('an instance name override counts as its name', () => {
    let p = createProject();
    const spec = { name: 'Rail', partType: 'board', length: 400, width: 89, thickness: 19, material: 'pine' } as const;
    const a = addPart(p, p.rootId, spec, [0, 0, 0]);
    const b = addPart(a.project, p.rootId, spec, [0, 0, 100]);
    p = b.project;
    getAssembly(p, p.rootId).children[1].name = 'Front rail';
    expect(displayName(p, p.rootId, a.instanceId)).toBe('Rail');
    expect(displayName(p, p.rootId, b.instanceId)).toBe('Front rail');
  });
});
