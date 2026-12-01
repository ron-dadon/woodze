import { describe, expect, it } from 'vitest';
import { addPart, countUsages, duplicateInstances, duplicateInstancesUnique, makeComponent, makeInstancesUnique, createProject, updatePartDef } from './project';
import { flattenLeaves, getAssembly } from './geometry';
import type { AssemblyDef, Project } from './types';

const board = { name: 'Leg', partType: 'board', length: 400, width: 38, thickness: 38, material: 'pine' } as never;

/** a "Stool" component holding two copies of a nested "Leg" component */
function stool(): { p: Project; stoolInst: string; stoolDef: string } {
  let p = createProject();
  p = addPart(p, p.rootId, board, [0, 19, 0]).project;
  const leg = makeComponent(p, p.rootId, [getAssembly(p, p.rootId).children[0].id], 'Leg');
  p = duplicateInstances(leg.project, leg.project.rootId, [leg.instanceId], [200, 0, 0]).project;
  const ids = getAssembly(p, p.rootId).children.map((c) => c.id);
  const s = makeComponent(p, p.rootId, ids, 'Stool');
  return { p: s.project, stoolInst: s.instanceId, stoolDef: s.defId };
}

const defOf = (p: Project, instId: string) => getAssembly(p, p.rootId).children.find((c) => c.id === instId)!.defId;

describe('duplicate unique / make unique', () => {
  it('plain duplicate shares the component; unique duplicate makes a new one', () => {
    const { p, stoolInst, stoolDef } = stool();
    const shared = duplicateInstances(p, p.rootId, [stoolInst], [0, 0, 600]);
    expect(defOf(shared.project, shared.newIds[0])).toBe(stoolDef);

    const u = duplicateInstancesUnique(p, p.rootId, [stoolInst], [0, 0, 600]);
    const newDef = defOf(u.project, u.newIds[0]);
    expect(newDef).not.toBe(stoolDef);
    expect(u.project.definitions[newDef].name).toBe('Stool 2');
    expect((u.project.definitions[newDef] as AssemblyDef).isComponent).toBe(true);
    expect(countUsages(u.project, stoolDef)).toBe(1);
  });

  it('editing a part deep inside the unique copy leaves the original alone', () => {
    const { p, stoolInst, stoolDef } = stool();
    const u = duplicateInstancesUnique(p, p.rootId, [stoolInst], [0, 0, 600]);
    const newDef = u.project.definitions[defOf(u.project, u.newIds[0])] as AssemblyDef;
    // nested leg component was copied too, and the two legs in the copy still share it
    const origLegDefs = new Set((p.definitions[stoolDef] as AssemblyDef).children.map((c) => c.defId));
    const copyLegDefs = new Set(newDef.children.map((c) => c.defId));
    expect(copyLegDefs.size).toBe(1);
    expect([...copyLegDefs][0]).not.toBe([...origLegDefs][0]);
    const legCopy = u.project.definitions[[...copyLegDefs][0]] as AssemblyDef;
    const partId = legCopy.children[0].defId;
    const edited = updatePartDef(u.project, partId, { length: 999 });
    const lengths = (instId: string) =>
      flattenLeaves(edited, edited.rootId)
        .filter((l) => l.path[0] === instId)
        .map((l) => l.def.length);
    expect(lengths(stoolInst)).toEqual([400, 400]);
    expect(lengths(u.newIds[0])).toEqual([999, 999]);
  });

  it('make unique detaches an existing copy in place', () => {
    const { p, stoolInst, stoolDef } = stool();
    const d = duplicateInstances(p, p.rootId, [stoolInst], [0, 0, 600]);
    const before = getAssembly(d.project, d.project.rootId).children.find((c) => c.id === d.newIds[0])!;
    const u = makeInstancesUnique(d.project, d.project.rootId, d.newIds);
    const after = getAssembly(u, u.rootId).children.find((c) => c.id === d.newIds[0])!;
    expect(after.defId).not.toBe(stoolDef);
    expect(after.position).toEqual(before.position);
    expect(defOf(u, stoolInst)).toBe(stoolDef);
  });
});
