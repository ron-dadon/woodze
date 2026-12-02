import { describe, expect, it } from 'vitest';
import { addPart, createProject, duplicateInstances, makeComponent, removeLinkedJoints, type NewPartSpec } from './project';
import { getAssembly } from './geometry';
import { quatFromAxes } from './example';
import { contextFor, JOINT_SPECS } from './joints';
import { applyJoinRequest, editJoinRequest, newJoinRequest, newJoinRequestAmong, newJoinRequestAround, pairChoices, pairStatus, planJoin, togglePair } from '../ui/joinLogic';
import type { JoinRequest } from '../store/useStore';
import type { Project } from './types';

const panel = (name: string, length: number, width: number, thickness = 18): NewPartSpec => ({ name, partType: 'panel', length, width, thickness, material: 'plywood' });

/** A 600 × 700 × 500 box (component) with a 6 mm back panel against its back edges. */
function cabinet(asComponent = true): { p: Project; box: string; back: string; parts: string[] } {
  let p = createProject();
  const ids: string[] = [];
  const add = (spec: NewPartSpec, pos: [number, number, number], rot?: ReturnType<typeof quatFromAxes>) => {
    const r = addPart(p, p.rootId, spec, pos, rot);
    p = r.project;
    return r.instanceId;
  };
  const upright = quatFromAxes([0, 1, 0], [1, 0, 0]);
  ids.push(add(panel('Bottom', 600, 500), [0, 9, 0]));
  ids.push(add(panel('Top', 600, 500), [0, 691, 0]));
  ids.push(add(panel('Left side', 664, 500), [-291, 350, 0], upright));
  ids.push(add(panel('Right side', 664, 500), [291, 350, 0], upright));
  const back = add(panel('Back', 600, 700, 6), [0, 350, -253], quatFromAxes([1, 0, 0], [0, 0, 1]));
  if (!asComponent) return { p, box: '', back, parts: ids };
  const m = makeComponent(p, p.rootId, ids, 'Box');
  return { p: m.project, box: m.instanceId, back, parts: ids };
}

const nails = (p: Project, req: JoinRequest, asmId = p.rootId): JoinRequest => {
  const ctx = contextFor(p, asmId, req.a, req.b)!;
  return { ...req, type: 'nails', params: JOINT_SPECS.nails.defaults(ctx) };
};
const joints = (p: Project) => getAssembly(p, p.rootId).joints;

describe('joining a part to every part of a component it touches', () => {
  it('a new join covers all four box parts the back touches', () => {
    const { p, box, back } = cabinet();
    const req = nails(p, newJoinRequest(p, p.rootId, back, box)!);
    expect(1 + (req.also?.length ?? 0)).toBe(4);
    const plan = planJoin(p, p.rootId, req);
    expect(plan.every((x) => !x.skip && x.fasteners > 0)).toBe(true);
    const q = applyJoinRequest(p, p.rootId, req);
    const js = joints(q);
    expect(js).toHaveLength(4);
    expect(new Set(js.map((j) => j.link)).size).toBe(1);
    expect(js[0].link).toBeTruthy();
    expect(js.every((j) => j.type === 'nails')).toBe(true);
  });

  it('settings changed on the main pair carry to the others', () => {
    const { p, box, back } = cabinet();
    const base = nails(p, newJoinRequest(p, p.rootId, back, box)!);
    const q = applyJoinRequest(p, p.rootId, { ...base, params: { ...base.params, length: 32 } });
    expect(joints(q).every((j) => j.params.length === 32)).toBe(true);
  });

  it('unticked pairs are left out; a second join only offers the pairs still free', () => {
    const { p, box, back } = cabinet();
    const req = nails(p, newJoinRequest(p, p.rootId, back, box)!);
    const dropped = req.also![0];
    const q = applyJoinRequest(p, p.rootId, togglePair(p, p.rootId, req, dropped, false));
    expect(joints(q)).toHaveLength(3);
    const again = newJoinRequest(q, q.rootId, back, box)!;
    expect(again.also).toBeUndefined();
    expect([again.a.path.join(), again.b.path.join()].sort()).toEqual([dropped.a.path.join(), dropped.b.path.join()].sort());
  });

  it('unticking the main pair of a new join hands over to the next pair', () => {
    const { p, box, back } = cabinet();
    const req = nails(p, newJoinRequest(p, p.rootId, back, box)!);
    const next = togglePair(p, p.rootId, req, req, false);
    expect(next.a).toEqual(req.also![0].a);
    expect(next.also).toHaveLength(2);
  });

  it('editing updates, removes and adds linked joints; delete removes them all', () => {
    const { p, box, back } = cabinet();
    const q = applyJoinRequest(p, p.rootId, nails(p, newJoinRequest(p, p.rootId, back, box)!));
    const edit = editJoinRequest(q, q.rootId, joints(q)[0].id)!;
    expect(edit.also).toHaveLength(3);
    expect(pairChoices(q, q.rootId, edit).every((c) => c.on)).toBe(true);
    // drop one pair, change the length
    const r = applyJoinRequest(q, q.rootId, { ...togglePair(q, q.rootId, edit, edit.also![1], false), params: { ...edit.params, length: 40 } });
    expect(joints(r)).toHaveLength(3);
    expect(joints(r)[0].id).toBe(joints(q)[0].id);
    expect(joints(r).every((j) => j.params.length === 40 && j.link === joints(q)[0].link)).toBe(true);
    // tick it again
    const edit2 = editJoinRequest(r, r.rootId, joints(r)[0].id)!;
    const free = pairChoices(r, r.rootId, edit2).filter((c) => !c.on);
    expect(free).toHaveLength(1);
    const s = applyJoinRequest(r, r.rootId, togglePair(r, r.rootId, edit2, free[0], true));
    expect(joints(s)).toHaveLength(4);
    expect(new Set(joints(s).map((j) => j.link)).size).toBe(1);
    expect(joints(removeLinkedJoints(s, s.rootId, joints(s)[2].id))).toHaveLength(0);
  });

  it('a lone joint keeps no link', () => {
    const { p, box, back } = cabinet();
    const req = nails(p, newJoinRequest(p, p.rootId, back, box)!);
    const q = applyJoinRequest(p, p.rootId, { ...req, also: [] });
    expect(joints(q)).toHaveLength(1);
    expect(joints(q)[0].link).toBeUndefined();
  });

  it('a half lap joins one pair only', () => {
    const { p, box, back } = cabinet();
    const req = newJoinRequest(p, p.rootId, back, box)!;
    const plan = planJoin(p, p.rootId, { ...req, type: 'halflap' });
    expect(plan.slice(1).every((x) => x.skip)).toBe(true);
  });

  it('copies get their own link', () => {
    const { p, box, back } = cabinet();
    const q = applyJoinRequest(p, p.rootId, nails(p, newJoinRequest(p, p.rootId, back, box)!));
    const d = duplicateInstances(q, q.rootId, [box, back], [1000, 0, 0]).project;
    const links = new Set(joints(d).map((j) => j.link));
    expect(joints(d)).toHaveLength(8);
    expect(links.size).toBe(2);
  });
});

describe('joining to every touching part when the box is loose parts', () => {
  it('one selected part joins to every part it touches', () => {
    const { p, back } = cabinet(false);
    const req = nails(p, newJoinRequestAround(p, p.rootId, back)!);
    const q = applyJoinRequest(p, p.rootId, req);
    expect(joints(q)).toHaveLength(4);
    expect(joints(q).every((j) => [j.a.path[0], j.b.path[0]].includes(back))).toBe(true);
    expect(new Set(joints(q).map((j) => j.link)).size).toBe(1);
    // nothing left to join around it
    expect(newJoinRequestAround(q, q.rootId, back)).toBeNull();
  });

  it('several selected: the back pairs start on, the box corners are offered off', () => {
    const { p, back, parts } = cabinet(false);
    const req = nails(p, newJoinRequestAmong(p, p.rootId, [back, ...parts])!);
    const choices = pairChoices(p, p.rootId, req);
    const on = choices.filter((c) => c.on);
    expect(on).toHaveLength(4);
    expect(on.every((c) => [c.a.path[0], c.b.path[0]].includes(back))).toBe(true);
    // sides against top and bottom
    expect(choices.filter((c) => !c.on)).toHaveLength(4);
  });

  it('partly joined: the pair reads as touching and Join covers the rest', () => {
    const { p, box, back } = cabinet();
    const first = nails(p, newJoinRequest(p, p.rootId, back, box)!);
    const q = applyJoinRequest(p, p.rootId, { ...first, also: [] });
    const st = pairStatus(q, q.rootId, back, box);
    expect(st.state).toBe('touching');
    expect(st.free).toBe(3);
    const r = applyJoinRequest(q, q.rootId, nails(q, newJoinRequest(q, q.rootId, back, box)!));
    expect(joints(r)).toHaveLength(4);
    expect(pairStatus(r, r.rootId, back, box).state).toBe('joined');
  });
});

describe('two copies of a nailed box side by side', () => {
  it('their nail heads meet on the shared outer faces without clashing', async () => {
    const { buildSceneData } = await import('../viewport/sceneData');
    // full-height sides, top / shelf / bottom between them (like the user's cabinet)
    let p = createProject();
    const add = (spec: NewPartSpec, pos: [number, number, number], rot?: ReturnType<typeof quatFromAxes>) => {
      const r = addPart(p, p.rootId, spec, pos, rot);
      p = r.project;
      return r.instanceId;
    };
    const upright = quatFromAxes([0, 1, 0], [1, 0, 0]);
    const sides = [add(panel('Left side', 700, 500), [-291, 350, 0], upright), add(panel('Right side', 700, 500), [291, 350, 0], upright)];
    const ids = [...sides, add(panel('Bottom', 564, 500), [0, 9, 0]), add(panel('Shelf', 564, 500), [0, 350, 0]), add(panel('Top', 564, 500), [0, 691, 0])];
    const m = makeComponent(p, p.rootId, ids, 'Box');
    let q = m.project;
    const defId = getAssembly(q, q.rootId).children.find((c) => c.id === m.instanceId)!.defId;
    // nailed through each side into the ends of the top, shelf and bottom
    for (const side of sides) q = applyJoinRequest(q, defId, nails(q, newJoinRequestAround(q, defId, side)!, defId));
    expect(getAssembly(q, defId).joints).toHaveLength(6);
    // a second box right against the first one's right side
    const d = duplicateInstances(q, q.rootId, [m.instanceId], [600, 0, 0]).project;
    const scene = buildSceneData(d, [], null);
    // the nails run sideways, heads on the outer faces of the sides
    const { Vector3 } = await import('three');
    const f = scene.fasteners[0];
    const dir = new Vector3(...f.fastener.end).applyMatrix4(f.world).sub(new Vector3(...f.fastener.start).applyMatrix4(f.world));
    expect(Math.abs(dir.x)).toBeGreaterThan(10);
    expect(scene.clashes).toEqual([]);
  });
});
