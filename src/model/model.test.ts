import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three';
import { formatLength, parseLength } from './units';
import { findContact, findOverlap } from './contacts';
import { centeredBox, flattenLeaves, getAssembly, isAxisAligned, leafAABB, resolvePath } from './geometry';
import {
  addJoint,
  addPart,
  connectedInstances,
  createProject,
  deleteInstances,
  duplicateInstances,
  explodeInstance,
  makeComponent,
  rotateInstances,
  rotationFromEulerDeg,
  type NewPartSpec,
} from './project';
import { applicableJoints, classifyHousing, contextFor, evaluateJoint, insetFits, jointAdvice, JOINT_SPECS, shouldSwap, spread, suggestedJointType } from './joints';
import { isSupported, pushOut, restingHeight, snapDelta } from './snapping';
import { computeCutList } from './cutlist';
import { parseProjectFile, serializeProject } from './fileFormat';
import type { Project, Vec3 } from './types';
import { buildExampleProject } from './example';

const board = (length: number, width = 89, thickness = 38): NewPartSpec => ({
  name: '2x4',
  partType: 'board',
  length,
  width,
  thickness,
  material: 'pine',
});
const panel = (length: number, width: number, thickness = 18): NewPartSpec => ({
  name: 'Ply',
  partType: 'panel',
  length,
  width,
  thickness,
  material: 'plywood',
});

function place(p: Project, spec: NewPartSpec, pos: Vec3, rotDeg: Vec3 = [0, 0, 0]) {
  const r = addPart(p, p.rootId, spec, pos, rotationFromEulerDeg(rotDeg));
  return { p: r.project, id: r.instanceId };
}

describe('units', () => {
  it('parses many formats', () => {
    expect(parseLength('89', 'mm')).toBe(89);
    expect(parseLength('8.9cm', 'mm')).toBeCloseTo(89);
    expect(parseLength('3.5in', 'mm')).toBeCloseTo(88.9);
    expect(parseLength('3 1/2"', 'mm')).toBeCloseTo(88.9);
    expect(parseLength('3-1/2in', 'mm')).toBeCloseTo(88.9);
    expect(parseLength('1/2', 'in')).toBeCloseTo(12.7);
    expect(parseLength("2'", 'mm')).toBeCloseTo(609.6);
    expect(parseLength('abc', 'mm')).toBeNull();
    expect(parseLength('1/0', 'mm')).toBeNull();
  });
  it('formats inches as fractions', () => {
    expect(formatLength(88.9, 'in')).toBe('3 1/2"');
    expect(formatLength(19.05, 'in')).toBe('3/4"');
    expect(formatLength(38, 'mm')).toBe('38 mm');
  });
});

describe('contacts', () => {
  it('finds a face contact on +X', () => {
    const c = findContact([100, 38, 89], { min: [50, -19, -44.5], max: [150, 19, 44.5] });
    expect(c).not.toBeNull();
    expect(c!.axis).toBe(0);
    expect(c!.sign).toBe(1);
    expect(c!.area).toBeCloseTo(38 * 89);
  });
  it('rejects separated boxes and edge-only touch', () => {
    expect(findContact([100, 38, 89], { min: [55, -19, -44.5], max: [150, 19, 44.5] })).toBeNull();
    // touching along an edge line only
    expect(findContact([100, 38, 89], { min: [50, 19, -44.5], max: [150, 57, 44.5] })).toBeNull();
  });
  it('finds a volume overlap', () => {
    const o = findOverlap([100, 38, 89], { min: [-20, -19, -100], max: [20, 19, 100] });
    expect(o).toEqual({ min: [-20, -19, -44.5], max: [20, 19, 44.5] });
  });
  it('detects axis alignment', () => {
    expect(isAxisAligned(new Matrix4().makeRotationY(Math.PI / 2))).toBe(true);
    expect(isAxisAligned(new Matrix4().makeRotationY(0.3))).toBe(false);
  });
});

describe('joints', () => {
  /** Shelf (panel) end butting against the face of a side panel. */
  function shelfAgainstSide() {
    let p = createProject();
    // side panel standing up: length along Y (rotate Z 90), thickness along X
    let r = place(p, panel(600, 300), [0, 300, 0], [0, 0, 90]);
    p = r.p;
    const side = r.id;
    // side occupies x in [-9, 9]. Shelf lies flat to the right: x from 9 to 409
    r = place(p, panel(400, 300), [209, 200, 0]);
    p = r.p;
    return { p, side, shelf: r.id };
  }

  it('evaluates contact and suggests receiving part', () => {
    const { p, side, shelf } = shelfAgainstSide();
    const ctx = contextFor(p, p.rootId, { path: [side] }, { path: [shelf] })!;
    expect(ctx.aligned).toBe(true);
    expect(ctx.contact).not.toBeNull();
    expect(shouldSwap(ctx)).toBe(false);
    const swapped = contextFor(p, p.rootId, { path: [shelf] }, { path: [side] })!;
    expect(shouldSwap(swapped)).toBe(true);
    expect(classifyHousing(ctx)).toBe('dado');
  });

  it('dado cuts A and lengthens B by depth', () => {
    const { p, side, shelf } = shelfAgainstSide();
    const ctx = contextFor(p, p.rootId, { path: [side] }, { path: [shelf] })!;
    const params = JOINT_SPECS.dado.defaults(ctx);
    expect(params.depth).toBe(6);
    const { project } = addJoint(p, p.rootId, 'dado', { path: [side] }, { path: [shelf] }, params);
    const asm = project.definitions[project.rootId];
    if (asm.kind !== 'assembly') throw new Error();
    const ev = evaluateJoint(project, project.rootId, asm.joints[0]);
    expect(ev.ok).toBe(true);
    if (!ev.ok) return;
    expect(ev.features.cutsA).toHaveLength(1);
    expect(ev.features.addsB).toHaveLength(1);
    // B add is at B's -X end and 6mm long
    const add = ev.features.addsB[0];
    expect(add.max[0] - add.min[0]).toBeCloseTo(6);
    expect(add.max[0]).toBeCloseTo(-200);
    const cl = computeCutList(project);
    const shelfRow = cl.parts.find((r) => r.width === 300 && r.length !== 600)!;
    expect(shelfRow.length).toBe(406);
  });

  it('screws default sensibly and are placed through A into B', () => {
    const { p, side, shelf } = shelfAgainstSide();
    const ctx = contextFor(p, p.rootId, { path: [side] }, { path: [shelf] })!;
    const d = JOINT_SPECS.screws.defaults(ctx);
    expect(d.count).toBe(3); // 300mm contact → round(300/150)+1
    expect(d.rows).toBe(1); // shelf is 18mm thick → narrow footprint
    expect(d.length).toBe(70); // 18 + min(2/3*400, 50) = 68 → next standard 70
  });

  it('mortise & tenon only when B meets A with its end', () => {
    let p = createProject();
    let r = place(p, board(600, 89, 89), [0, 300, 0], [0, 0, 90]); // post standing, x in [-44.5,44.5]
    p = r.p;
    const post = r.id;
    r = place(p, board(400), [44.5 + 200, 400, 0]); // rail end hits post face
    p = r.p;
    const rail = r.id;
    const ctx = contextFor(p, p.rootId, { path: [post] }, { path: [rail] })!;
    expect(JOINT_SPECS.mortise.applicable(ctx)).toBeNull();
    const params = JOINT_SPECS.mortise.defaults(ctx);
    const res = JOINT_SPECS.mortise.compute(ctx, params);
    expect(res.ok).toBe(true);
    // swapped: post's side is not an end → not applicable
    const ctx2 = contextFor(p, p.rootId, { path: [rail] }, { path: [post] })!;
    expect(JOINT_SPECS.mortise.applicable(ctx2)).not.toBeNull();
  });

  it('half lap on crossing boards notches both halves', () => {
    let p = createProject();
    let r = place(p, board(600), [0, 19, 0]);
    p = r.p;
    const a = r.id;
    r = place(p, board(600), [0, 19, 0], [0, 90, 0]);
    p = r.p;
    const b = r.id;
    const ctx = contextFor(p, p.rootId, { path: [a] }, { path: [b] })!;
    expect(ctx.overlap).not.toBeNull();
    expect(JOINT_SPECS.halflap.applicable(ctx)).toBeNull();
    const params = JOINT_SPECS.halflap.defaults(ctx);
    expect(params.axis).toBe(1);
    const res = JOINT_SPECS.halflap.compute(ctx, params);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const ca = res.features.cutsA![0];
    const cb = res.features.cutsB![0];
    expect(ca.max[1] - ca.min[1]).toBeCloseTo(19);
    expect(cb.max[1] - cb.min[1]).toBeCloseTo(19);
    expect(ca.min[1]).toBeCloseTo(cb.max[1]);
  });

  it('half lap on stacked boards moves B into A', () => {
    let p = createProject();
    let r = place(p, board(600), [0, 19, 0]);
    p = r.p;
    const a = r.id;
    r = place(p, board(600), [0, 57, 0], [0, 90, 0]);
    p = r.p;
    const ctx = contextFor(p, p.rootId, { path: [a] }, { path: [r.id] })!;
    expect(ctx.contact?.axis).toBe(1);
    const mv = JOINT_SPECS.halflap.moveB!(ctx, JOINT_SPECS.halflap.defaults(ctx));
    expect(mv).toEqual([0, -38, 0]);
  });

  it('lists not-applicable joints with reasons for far apart parts', () => {
    let p = createProject();
    let r = place(p, board(600), [0, 19, 0]);
    p = r.p;
    const a = r.id;
    r = place(p, board(600), [0, 19, 500]);
    p = r.p;
    const ctx = contextFor(p, p.rootId, { path: [a] }, { path: [r.id] })!;
    expect(applicableJoints(ctx).every((x) => x.reason !== null)).toBe(true);
  });
});

describe('project ops', () => {
  function frame() {
    let p = createProject();
    const ids: string[] = [];
    for (const z of [0, 400]) {
      const r = place(p, board(600), [0, 19, z]);
      p = r.p;
      ids.push(r.id);
    }
    // cross piece on top
    const r = place(p, board(489), [0, 57, 200], [0, 90, 0]);
    p = r.p;
    ids.push(r.id);
    return { p, ids };
  }

  it('makeComponent re-bases transforms and keeps world positions + joints', () => {
    const { p: p0, ids } = frame();
    const j = addJoint(p0, p0.rootId, 'screws', { path: [ids[2]] }, { path: [ids[0]] }, { count: 2 });
    const before = flattenLeaves(j.project, j.project.rootId).map((l) => leafAABB(l));
    const res = makeComponent(j.project, j.project.rootId, [ids[0], ids[2]], 'Half frame');
    const after = flattenLeaves(res.project, res.project.rootId).map((l) => leafAABB(l));
    const sortKey = (b: { min: number[] }) => b.min.join(',');
    expect(after.map(sortKey).sort()).toEqual(before.map(sortKey).sort());
    const def = res.project.definitions[res.defId];
    expect(def.kind === 'assembly' && def.joints.length).toBe(1);
    const root = res.project.definitions[res.project.rootId];
    expect(root.kind === 'assembly' && root.children.length).toBe(2);
  });

  it('joint crossing the component boundary gets its path prefixed', () => {
    const { p: p0, ids } = frame();
    const j = addJoint(p0, p0.rootId, 'screws', { path: [ids[2]] }, { path: [ids[1]] }, {});
    const res = makeComponent(j.project, j.project.rootId, [ids[1]], 'Rail');
    const root = res.project.definitions[res.project.rootId];
    if (root.kind !== 'assembly') throw new Error();
    expect(root.joints[0].b.path).toEqual([res.instanceId, ids[1]]);
    expect(resolvePath(res.project, res.project.rootId, root.joints[0].b.path)).not.toBeNull();
    const ev = evaluateJoint(res.project, res.project.rootId, root.joints[0]);
    expect(ev.ok).toBe(true);
  });

  it('explode restores children and joints', () => {
    const { p: p0, ids } = frame();
    const j = addJoint(p0, p0.rootId, 'screws', { path: [ids[2]] }, { path: [ids[0]] }, {});
    const before = flattenLeaves(j.project, j.project.rootId).map((l) => leafAABB(l).min.join(',')).sort();
    const mc = makeComponent(j.project, j.project.rootId, ids, 'Frame');
    const ex = explodeInstance(mc.project, mc.project.rootId, mc.instanceId);
    const after = flattenLeaves(ex.project, ex.project.rootId).map((l) => leafAABB(l).min.join(',')).sort();
    expect(after).toEqual(before);
    const root = ex.project.definitions[ex.project.rootId];
    if (root.kind !== 'assembly') throw new Error();
    expect(root.joints).toHaveLength(1);
    expect(evaluateJoint(ex.project, ex.project.rootId, root.joints[0]).ok).toBe(true);
    // definition kept in the library
    expect(ex.project.definitions[mc.defId]).toBeDefined();
  });

  it('component instances share a definition; duplicates of parts do not', () => {
    const { p: p0, ids } = frame();
    const mc = makeComponent(p0, p0.rootId, ids, 'Frame');
    const dup = duplicateInstances(mc.project, mc.project.rootId, [mc.instanceId], [800, 0, 0]);
    const root = dup.project.definitions[dup.project.rootId];
    if (root.kind !== 'assembly') throw new Error();
    expect(root.children.filter((c) => c.defId === mc.defId)).toHaveLength(2);
    const d2 = duplicateInstances(p0, p0.rootId, [ids[0]], [0, 0, 100]);
    const r2 = d2.project.definitions[d2.project.rootId];
    if (r2.kind !== 'assembly') throw new Error();
    const orig = r2.children.find((c) => c.id === ids[0])!;
    const copy = r2.children.find((c) => c.id === d2.newIds[0])!;
    expect(copy.defId).not.toBe(orig.defId);
  });

  it('delete removes dangling joints and unused definitions', () => {
    const { p: p0, ids } = frame();
    const j = addJoint(p0, p0.rootId, 'screws', { path: [ids[2]] }, { path: [ids[0]] }, {});
    const n = Object.keys(j.project.definitions).length;
    const d = deleteInstances(j.project, j.project.rootId, [ids[0]]);
    const root = d.definitions[d.rootId];
    expect(root.kind === 'assembly' && root.joints.length).toBe(0);
    expect(Object.keys(d.definitions).length).toBe(n - 1);
  });

  it('connectedInstances follows joints', () => {
    const { p: p0, ids } = frame();
    let p = addJoint(p0, p0.rootId, 'screws', { path: [ids[2]] }, { path: [ids[0]] }, {}).project;
    p = addJoint(p, p.rootId, 'screws', { path: [ids[2]] }, { path: [ids[1]] }, {}).project;
    expect(connectedInstances(p, p.rootId, [ids[0]]).sort()).toEqual([...ids].sort());
  });

  it('rotate 90° keeps axis alignment and stays above floor', () => {
    const { p: p0, ids } = frame();
    const p = rotateInstances(p0, p0.rootId, [ids[0]], 2, Math.PI / 2);
    const leaf = flattenLeaves(p, p.rootId).find((l) => l.path[0] === ids[0])!;
    expect(isAxisAligned(leaf.matrix)).toBe(true);
    expect(leafAABB(leaf).min[1]).toBeGreaterThanOrEqual(-0.01);
  });
});

describe('snapping', () => {
  const opts = { threshold: 10, floor: true, grid: 0, enabled: true };
  it('snaps face to face', () => {
    const moving = [{ min: [105, 0, 0], max: [205, 38, 89] }] as never;
    const other = [{ min: [0, 0, 0], max: [100, 38, 89] }] as never;
    const r = snapDelta(moving, other, [true, false, true], opts);
    expect(r.delta[0]).toBeCloseTo(-5);
    expect(r.guides[0].kind).toBe('face');
  });
  it('snaps to floor and ignores far boxes', () => {
    const moving = [{ min: [500, 4, 0], max: [600, 42, 89] }] as never;
    const other = [{ min: [0, 0, 0], max: [100, 38, 89] }] as never;
    const r = snapDelta(moving, other, [true, true, true], opts);
    expect(r.delta[1]).toBeCloseTo(-4);
    expect(r.delta[0]).toBe(0);
  });
  it('uses the grid when no snap is close', () => {
    const moving = [{ min: [503, 0, 0], max: [603, 38, 89] }] as never;
    const r = snapDelta(moving, [], [true, false, false], { ...opts, grid: 10 });
    expect(r.delta[0]).toBeCloseTo(-3);
  });
});

describe('file format', () => {
  it('round-trips and assigns a new id', () => {
    let p = createProject('Bench');
    p = place(p, board(600), [0, 19, 0]).p;
    const text = serializeProject(p);
    const back = parseProjectFile(text);
    expect(back.id).not.toBe(p.id);
    expect(back.name).toBe('Bench');
    expect(Object.keys(back.definitions)).toEqual(Object.keys(p.definitions));
  });
  it('rejects garbage with readable errors', () => {
    expect(() => parseProjectFile('nope')).toThrow(/JSON/);
    expect(() => parseProjectFile('{"a":1}')).toThrow(/Woodze/);
    expect(() => parseProjectFile(JSON.stringify({ format: 'woodze-project', version: 99, project: {} }))).toThrow(/newer/);
    const bad = JSON.parse(serializeProject(createProject()));
    bad.project.rootId = 'missing';
    expect(() => parseProjectFile(JSON.stringify(bad))).toThrow(/Root/);
  });
  it('detects cycles', () => {
    const p = createProject();
    const bad = JSON.parse(serializeProject(p));
    const root = bad.project.definitions[p.rootId];
    root.children.push({ id: 'x', defId: p.rootId, position: [0, 0, 0], rotation: [0, 0, 0, 1] });
    expect(() => parseProjectFile(JSON.stringify(bad))).toThrow(/cycle/);
  });
});

describe('geometry', () => {
  it('centred box', () => {
    expect(centeredBox([2, 4, 6])).toEqual({ min: [-1, -2, -3], max: [1, 2, 3] });
  });
});

describe('fastener placement', () => {
  it('no screws or nails when A is too deep to drive through (board end to end)', () => {
    let p = createProject();
    let r = place(p, board(900), [0, 19, 0]);
    p = r.p;
    const a = r.id;
    r = place(p, board(900), [900, 19, 0]);
    p = r.p;
    const ctx = contextFor(p, p.rootId, { path: [a] }, { path: [r.id] })!;
    expect(JOINT_SPECS.screws.applicable(ctx)).toMatch(/900 mm deep/);
    expect(JOINT_SPECS.nails.applicable(ctx)).not.toBeNull();
    expect(JOINT_SPECS.dowels.applicable(ctx)).toBeNull();
    expect(suggestedJointType(ctx)).toBe('dowels');
  });

  it('two sheets edge to edge: dowels or pocket screws, not screws / nails / tenons', () => {
    // the reported case: two 400 × 300 × 18 tops meeting end to end
    let p = createProject();
    let r = place(p, panel(400, 300), [0, 459, 0]);
    p = r.p;
    const a = r.id;
    r = place(p, panel(400, 300), [400, 459, 0]);
    p = r.p;
    const ctx = contextFor(p, p.rootId, { path: [a] }, { path: [r.id] })!;
    expect(ctx.contact).not.toBeNull();
    const ok = applicableJoints(ctx)
      .filter((x) => !x.reason)
      .map((x) => x.type);
    expect(ok).toEqual(expect.arrayContaining(['dowels', 'pocket', 'butt']));
    expect(ok).not.toContain('screws');
    expect(ok).not.toContain('nails');
    expect(ok).not.toContain('mortise');
    expect(suggestedJointType(ctx)).toBe('dowels');
  });

  it('screws still offered through a thin part, head on its outer face', () => {
    // 18 mm top lying on a 2x4 edge
    let p = createProject();
    let r = place(p, panel(600, 300), [0, 98, 0]);
    p = r.p;
    const top = r.id;
    r = place(p, board(600, 89, 38), [0, 44.5, 0], [90, 0, 0]);
    p = r.p;
    const ctx = contextFor(p, p.rootId, { path: [top] }, { path: [r.id] })!;
    expect(JOINT_SPECS.screws.applicable(ctx)).toBeNull();
    expect(suggestedJointType(ctx)).toBe('screws');
    const params = JOINT_SPECS.screws.defaults(ctx);
    const res = JOINT_SPECS.screws.compute(ctx, params);
    if (!res.ok) throw new Error(res.reason);
    for (const f of res.features.fasteners!) {
      expect(f.start[1]).toBeCloseTo(9); // top face of the 18 mm sheet (A frame)
      expect(f.end[1]).toBeLessThan(-9); // reaches into the board below
    }
  });
});

describe('pretty units', () => {
  it('formats and parses unicode fractions', async () => {
    const { prettyLength } = await import('./units');
    expect(prettyLength(438.15, 'in')).toBe('17¼″');
    expect(prettyLength(19.05, 'in')).toBe('¾″');
    expect(prettyLength(4.7625, 'in')).toBe('³⁄₁₆″');
    // two-digit tops in plain digits, so ¹¹⁄₁₆ isn't read as 1 1/16
    expect(prettyLength(18, 'in')).toBe('11/16″'); // was shown as 1 1/16″
    expect(prettyLength(20.6375, 'in')).toBe('13/16″');
    expect(prettyLength(25.4 + 18, 'in')).toBe('1 11/16″');
    expect(parseLength('1 11/16″', 'mm')).toBeCloseTo(42.8625);
    expect(prettyLength(914.4, 'in')).toBe('36″');
    expect(prettyLength(438, 'mm')).toBe('438 mm');
    expect(parseLength('17¼″', 'mm')).toBeCloseTo(438.15);
    expect(parseLength('³⁄₁₆″', 'mm')).toBeCloseTo(4.7625);
    expect(parseLength('2′', 'mm')).toBeCloseTo(609.6);
    expect(parseLength('¾', 'in')).toBeCloseTo(19.05);
  });
});

describe('snapping corner case', () => {
  it('does not face-snap the same box on two axes (corner-to-corner)', () => {
    const opts = { threshold: 12, floor: false, grid: 0, enabled: true };
    // moving board sits diagonally off the end of the other: 5 mm gap in x, 8 mm off in z
    const other = [{ min: [0, 0, 0], max: [438, 38, 38] }] as never;
    const moving = [{ min: [443, 0, 46], max: [881, 38, 84] }] as never;
    const r = snapDelta(moving, other, [true, false, true], opts);
    // snapping both would leave the boards touching only along an edge; snapping
    // x alone would leave them 8 mm apart in z (no contact at all) - so neither
    expect(r.guides.filter((g) => g.kind === 'face')).toHaveLength(0);
    expect(r.delta[2]).toBeCloseTo(0);
  });

  it('snaps end to end once the boards overlap sideways', () => {
    const opts = { threshold: 12, floor: false, grid: 0, enabled: true };
    const other = [{ min: [0, 0, 0], max: [438, 38, 38] }] as never;
    const moving = [{ min: [443, 0, 6], max: [881, 38, 44] }] as never;
    const r = snapDelta(moving, other, [true, false, true], opts);
    expect(r.delta[0]).toBeCloseTo(-5); // end to end
    expect(r.delta[2]).toBeCloseTo(-6); // flush sides
  });
});

describe('snapping a rectangular frame (2x2 rails between two long boards)', () => {
  const box = (x0: number, z0: number, x1: number, z1: number) => ({ min: [x0, 0, z0], max: [x1, 38, z1] }) as never;
  // long boards along x, the far one already in place; a short rail already at the right end
  const front = box(0, 0, 900, 38);
  const back = box(0, 438, 900, 476);
  const rightRail = box(862, 38, 900, 438);
  const others = [front, back, rightRail];
  const rail = (dx: number, dz: number) => [box(dx, 38 + dz, 38 + dx, 438 + dz)];
  const snapAt = (dx: number, dz: number, threshold: number) =>
    snapDelta(rail(dx, dz), others, [true, false, true], { threshold, floor: true, grid: 5, enabled: true });

  it.each([8, 20, 40, 80])('lands the rail flush in the left corner (threshold %i mm)', (t) => {
    for (const [dx, dz] of [
      [5, 5],
      [-4, 3],
      [6, -6],
    ]) {
      const r = snapAt(dx, dz, t);
      expect(dx + r.delta[0]).toBeCloseTo(0);
      expect(dz + r.delta[2]).toBeCloseTo(0);
    }
  });

  it('never snaps the rail past the board ends, touching only at corners', () => {
    for (const t of [8, 20, 40, 80, 200]) {
      for (const dx of [-40, -20, -10, 0, 10, 20]) {
        for (const dz of [-10, 0, 10]) {
          const r = snapAt(dx, dz, t);
          for (const g of r.guides.filter((g) => g.kind === 'face')) {
            // a face snap must leave real overlap with its target on both other axes
            const x0 = dx + r.delta[0];
            const z0 = 38 + dz + r.delta[2];
            const m = { min: [x0, 0, z0], max: [x0 + 38, 38, z0 + 400] };
            const o = g.target!;
            for (const j of [0, 1, 2].filter((j) => j !== g.axis)) {
              expect(Math.min(m.max[j], o.max[j]) - Math.max(m.min[j], o.min[j])).toBeGreaterThan(0.5);
            }
          }
        }
      }
    }
  });

  it('caps the snap distance when zoomed out so a 38 mm rail cannot leap across a board', () => {
    // 30 mm off in x with a huge screen threshold: no snap in x (cap = 40% of 38 mm)
    const r = snapAt(30, 0, 200);
    expect(r.guides.find((g) => g.axis === 0)).toBeUndefined();
  });
});

describe('dragged parts are solid (pushOut)', () => {
  const box = (x0: number, z0: number, x1: number, z1: number) => ({ min: [x0, 0, z0], max: [x1, 38, z1] }) as never;
  const long = box(-450, 0, 450, 38);

  it('a board dropped onto another comes to rest against the side it came from', () => {
    const start = [box(-200, 281, 200, 319)];
    // dragged to overlap the long board almost fully in z
    expect(pushOut(start, [long], [true, false, true], [-155, 0, -276])).toEqual([-155, 0, -243]); // z 38..76
  });

  it('lets the piece overlap parts passed as pass-through (e.g. a half lap)', () => {
    const start = [box(-20, -10, 18, 28)];
    expect(pushOut(start, [long], [true, false, true], [30, 0, 0], new Set([0]))).toEqual([30, 0, 0]);
  });

  it('does nothing when there is no collision', () => {
    expect(pushOut([box(-200, 100, 200, 138)], [long], [true, false, true], [10, 0, -20])).toEqual([10, 0, -20]);
  });
});

describe('fastener spacing on small faces', () => {
  it('splits a 38 mm face evenly when the inset does not fit', () => {
    expect(spread(0, 38, 2, 20)).toEqual([9.5, 28.5]);
    const three = spread(0, 38, 3, 25);
    expect(three[1] - three[0]).toBeCloseTo(three[2] - three[1]);
    expect(three[0]).toBeCloseTo(38 / 6);
  });
  it('keeps the requested inset when there is room', () => {
    expect(spread(0, 400, 3, 25)).toEqual([25, 200, 375]);
  });
  it('centres a single fastener', () => {
    expect(spread(0, 38, 1, 20)).toEqual([19]);
  });
  it('keeps a big inset that fits (3 screws, 100 mm inset, 270 mm face)', () => {
    expect(spread(0, 270, 3, 100, 12)).toEqual([100, 135, 170]);
    expect(insetFits(0, 270, 3, 100, 12)).toBe(true);
  });
  it('spreads evenly when the inset would push fasteners closer than the minimum gap', () => {
    // 18 mm inset on a 38 mm face would leave 2 nails 2 mm apart
    expect(insetFits(0, 38, 2, 18, 12)).toBe(false);
    expect(spread(0, 38, 2, 18, 12)).toEqual([9.5, 28.5]);
    // 130 mm inset on 270 → 5 mm apart: too tight for 4 mm screws (12 mm)
    expect(spread(0, 270, 3, 130, 12)).toEqual([45, 135, 225]);
  });
});

describe('stacking (restingHeight)', () => {
  const frameRail = { min: [0, 0, 0], max: [900, 38, 38] } as never;
  const post = [{ min: [100, 0, 200], max: [138, 600, 238] }] as never; // standing on the floor, away from the rail

  it('rests on the floor when nothing is under its centre', () => {
    expect(restingHeight(post, [frameRail], 0, 0, 0).y).toBe(0);
  });
  it('rises onto a part whose top is under its centre', () => {
    const r = restingHeight(post, [frameRail], 0, -200, 0); // centre now at z 19, over the rail
    expect(r.y).toBe(38);
    expect(r.support).toBe(frameRail);
  });
  it('does not climb a part that is only partly under it (side contact)', () => {
    // post overlaps the rail by 13 mm but its centre (z 44) is beside it
    expect(restingHeight(post, [frameRail], 0, -175, 0).y).toBe(0);
  });
  it('picks the highest support', () => {
    const block = { min: [90, 38, 0], max: [150, 100, 38] } as never;
    expect(restingHeight(post, [frameRail, block], 0, -200, 0).y).toBe(100);
  });
  it('knows a piece on top of another is supported', () => {
    const onTop = [{ min: [100, 38, 0], max: [138, 638, 38] }] as never;
    expect(isSupported(onTop, [frameRail], true)).toBe(true);
    expect(isSupported([{ min: [100, 50, 200], max: [138, 650, 238] }] as never, [frameRail], true)).toBe(false);
  });
});

describe('Shift-drag axis lock', () => {
  it('locks to the floor axis the drag has moved furthest along', async () => {
    const { dominantFloorAxis } = await import('./snapping');
    expect(dominantFloorAxis([30, 0, -10])).toBe(0);
    expect(dominantFloorAxis([5, 40, -12])).toBe(2);
    expect(dominantFloorAxis([-50, 0, 49])).toBe(0);
  });
});

describe('rename to Woodze', () => {
  it('still imports files exported as Woodler', async () => {
    const { parseProjectFile, serializeProject } = await import('./fileFormat');
    const { createProject } = await import('./project');
    const text = serializeProject(createProject('Old one'));
    expect(JSON.parse(text).format).toBe('woodze-project');
    const legacy = text.replace('"woodze-project"', '"woodler-project"');
    expect(parseProjectFile(legacy).name).toBe('Old one');
  });
});

describe('joinery advice', () => {
  it('rail end against a leg: screws into end grain are flagged, pocket screws suggested', () => {
    const p = buildExampleProject();
    const stool = getAssembly(p, getAssembly(p, p.rootId).children[0].defId);
    const j = stool.joints.find((x) => x.type === 'mortise')!;
    const ctx = contextFor(p, stool.id, j.a, j.b)!;
    expect(jointAdvice(ctx, 'screws')[0]).toMatch(/end grain/);
    expect(jointAdvice(ctx, 'butt')[0]).toMatch(/Glue alone/);
    expect(jointAdvice(ctx, 'mortise')).toEqual([]);
    expect(jointAdvice(ctx, 'pocket')).toEqual([]);
    expect(suggestedJointType(ctx)).toBe('pocket');
  });
  it('top screwed down onto an apron edge (long grain): no advice', () => {
    const p = buildExampleProject();
    const stool = getAssembly(p, getAssembly(p, p.rootId).children[0].defId);
    const j = stool.joints.find((x) => x.type === 'screws')!;
    const ctx = contextFor(p, stool.id, j.a, j.b)!;
    expect(jointAdvice(ctx, 'screws')).toEqual([]);
    expect(suggestedJointType(ctx)).toBe('screws');
  });
});
