/**
 * Pure project operations. Every function returns a NEW project (input is never mutated).
 * See docs/DESIGN.md §3 for make-component / explode semantics.
 */
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { newId } from './ids';
import type { AssemblyDef, Definition, Instance, Joint, JointParams, JointType, PartDef, PartRef, Project, Quat, Units, Vec3 } from './types';
import {
  IDENTITY_QUAT,
  cleanQuat,
  decompose,
  getAssembly,
  instanceMatrix,
  leafAABB,
  leavesOfInstance,
  roundVec,
  unionBoxes,
} from './geometry';

const clone = <T>(v: T): T => structuredClone(v);

export function createProject(name = 'Untitled project', units: Units = 'mm'): Project {
  const now = new Date().toISOString();
  const root: AssemblyDef = { kind: 'assembly', id: newId('asm'), name: 'Scene', children: [], joints: [], isComponent: false };
  return { id: newId('prj'), name, units, rootId: root.id, definitions: { [root.id]: root }, createdAt: now, updatedAt: now };
}

function touch(p: Project): Project {
  p.updatedAt = new Date().toISOString();
  return p;
}

function editAssembly(project: Project, assemblyId: string, fn: (asm: AssemblyDef, p: Project) => void): Project {
  const p = clone(project);
  const asm = getAssembly(p, assemblyId);
  fn(asm, p);
  return touch(p);
}

export interface NewPartSpec {
  name: string;
  partType: PartDef['partType'];
  length: number;
  width: number;
  thickness: number;
  material: string;
  preset?: string;
}

export function addPart(
  project: Project,
  assemblyId: string,
  spec: NewPartSpec,
  position: Vec3,
  rotation: Quat = IDENTITY_QUAT,
): { project: Project; instanceId: string } {
  const def: PartDef = { kind: 'part', id: newId('part'), ...spec };
  const inst: Instance = { id: newId('i'), defId: def.id, position, rotation };
  const p = editAssembly(project, assemblyId, (asm, p) => {
    p.definitions[def.id] = def;
    asm.children.push(inst);
  });
  return { project: p, instanceId: inst.id };
}

export function insertComponent(
  project: Project,
  assemblyId: string,
  defId: string,
  position: Vec3,
): { project: Project; instanceId: string } {
  if (wouldCreateCycle(project, assemblyId, defId)) throw new Error('Cannot place a component inside itself.');
  const inst: Instance = { id: newId('i'), defId, position, rotation: IDENTITY_QUAT };
  const p = editAssembly(project, assemblyId, (asm) => {
    asm.children.push(inst);
  });
  return { project: p, instanceId: inst.id };
}

/** True if placing defId inside assemblyId would make an assembly contain itself. */
export function wouldCreateCycle(project: Project, assemblyId: string, defId: string): boolean {
  const seen = new Set<string>();
  const visit = (id: string): boolean => {
    if (id === assemblyId) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const d = project.definitions[id];
    if (!d || d.kind !== 'assembly') return false;
    return d.children.some((c) => visit(c.defId));
  };
  return visit(defId);
}

export function updatePartDef(project: Project, defId: string, patch: Partial<Omit<PartDef, 'kind' | 'id'>>): Project {
  const p = clone(project);
  const d = p.definitions[defId];
  if (!d || d.kind !== 'part') return project;
  Object.assign(d, patch);
  return touch(p);
}

export function renameDefinition(project: Project, defId: string, name: string): Project {
  const p = clone(project);
  const d = p.definitions[defId];
  if (!d) return project;
  d.name = name;
  return touch(p);
}

export function renameProject(project: Project, name: string): Project {
  return touch({ ...clone(project), name });
}

export function setUnits(project: Project, units: Units): Project {
  return touch({ ...clone(project), units });
}

export function setTransforms(
  project: Project,
  assemblyId: string,
  updates: { id: string; position?: Vec3; rotation?: Quat }[],
): Project {
  return editAssembly(project, assemblyId, (asm) => {
    for (const u of updates) {
      const inst = asm.children.find((c) => c.id === u.id);
      if (!inst) continue;
      if (u.position) inst.position = roundVec(u.position);
      if (u.rotation) inst.rotation = cleanQuat(u.rotation);
    }
  });
}

/**
 * Joined parts move as one (docs/DESIGN.md §5 "Joined parts move together"):
 * the instances `ids` plus everything connected to them through joints at this
 * level. Use it for every move / rotate so a joint is never pulled apart.
 */
export function jointGroup(project: Project, assemblyId: string, ids: string[]): string[] {
  return connectedInstances(project, assemblyId, ids);
}

/** Move instances by a vector in the assembly frame. */
export function translateInstances(project: Project, assemblyId: string, ids: string[], delta: Vec3): Project {
  return editAssembly(project, assemblyId, (asm) => {
    for (const inst of asm.children) {
      if (!ids.includes(inst.id)) continue;
      inst.position = roundVec([inst.position[0] + delta[0], inst.position[1] + delta[1], inst.position[2] + delta[2]]);
    }
  });
}

/**
 * Drop instances onto the floor (y = 0 of the assembly frame): each group of
 * joined parts moves straight down / up as one so its lowest face touches it.
 */
export function snapInstancesToFloor(project: Project, assemblyId: string, ids: string[]): Project {
  let next = project;
  const done = new Set<string>();
  for (const id of ids) {
    if (done.has(id)) continue;
    const group = jointGroup(project, assemblyId, [id]);
    group.forEach((g) => done.add(g));
    const bb = unionBoxes(group.flatMap((g) => leavesOfInstance(project, assemblyId, g).map(leafAABB)));
    if (!bb || Math.abs(bb.min[1]) < 1e-6) continue;
    next = translateInstances(next, assemblyId, group, [0, -bb.min[1], 0]);
  }
  return next;
}

/** Rotate instances 90°·k about a world axis through the selection's bounding-box centre (on its base). */
export function rotateInstances(project: Project, assemblyId: string, ids: string[], axis: 0 | 1 | 2, angle: number): Project {
  const boxes = ids.flatMap((id) => leavesOfInstance(project, assemblyId, id).map(leafAABB));
  const bb = unionBoxes(boxes);
  if (!bb) return project;
  const center: Vec3 = [(bb.min[0] + bb.max[0]) / 2, bb.min[1], (bb.min[2] + bb.max[2]) / 2];
  return rotateInstancesAbout(project, assemblyId, ids, [axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0], angle, center);
}

/** Middle of the instances' bounding box (assembly frame): the rotate handles' pivot. */
export function selectionCenter(project: Project, assemblyId: string, ids: string[]): Vec3 | null {
  const bb = unionBoxes(ids.flatMap((id) => leavesOfInstance(project, assemblyId, id).map(leafAABB)));
  return bb ? [(bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2] : null;
}

/** Rotate instances by `angle` (radians) about `axis` (assembly frame) through `center`; any angle. */
export function rotateInstancesAbout(project: Project, assemblyId: string, ids: string[], axis: Vec3, angle: number, center: Vec3): Project {
  if (Math.abs(angle) < 1e-9) return project;
  const axisV = new Vector3(...axis).normalize();
  const c = new Vector3(...center);
  const rot = new Matrix4().makeRotationAxis(axisV, angle);
  const pivot = new Matrix4().makeTranslation(c.x, c.y, c.z).multiply(rot).multiply(new Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  let p = editAssembly(project, assemblyId, (asm) => {
    for (const id of ids) {
      const inst = asm.children.find((c) => c.id === id);
      if (!inst) continue;
      const m = pivot.clone().multiply(instanceMatrix(inst));
      Object.assign(inst, decompose(m));
    }
  });
  // keep things above the floor when rotating on the root level
  if (assemblyId === p.rootId) p = dropToFloorIfBelow(p, assemblyId, ids);
  return p;
}

function dropToFloorIfBelow(project: Project, assemblyId: string, ids: string[]): Project {
  const bb = unionBoxes(ids.flatMap((id) => leavesOfInstance(project, assemblyId, id).map(leafAABB)));
  if (!bb || bb.min[1] >= -0.01) return project;
  const dy = -bb.min[1];
  const asm = getAssembly(project, assemblyId);
  return setTransforms(
    project,
    assemblyId,
    ids.map((id) => {
      const inst = asm.children.find((c) => c.id === id)!;
      return { id, position: [inst.position[0], inst.position[1] + dy, inst.position[2]] as Vec3 };
    }),
  );
}

export function deleteInstances(project: Project, assemblyId: string, ids: string[]): Project {
  const set = new Set(ids);
  const p = editAssembly(project, assemblyId, (asm) => {
    asm.children = asm.children.filter((c) => !set.has(c.id));
    asm.joints = asm.joints.filter((j) => !set.has(j.a.path[0]) && !set.has(j.b.path[0]));
  });
  return gcDefinitions(p);
}

/**
 * Duplicate instances. Parts get their own copy of the definition (editing the copy's
 * size must not change the original); components share their definition (reuse).
 * Joints between duplicated instances are duplicated too.
 */
export function duplicateInstances(
  project: Project,
  assemblyId: string,
  ids: string[],
  offset: Vec3,
): { project: Project; newIds: string[] } {
  const map = new Map<string, string>();
  const p = editAssembly(project, assemblyId, (asm, p) => {
    for (const id of ids) {
      const inst = asm.children.find((c) => c.id === id);
      if (!inst) continue;
      const def = p.definitions[inst.defId];
      let defId = inst.defId;
      if (def?.kind === 'part') {
        const copy: PartDef = { ...def, id: newId('part') };
        p.definitions[copy.id] = copy;
        defId = copy.id;
      }
      const ni: Instance = {
        ...clone(inst),
        id: newId('i'),
        defId,
        position: [inst.position[0] + offset[0], inst.position[1] + offset[1], inst.position[2] + offset[2]],
      };
      map.set(id, ni.id);
      asm.children.push(ni);
    }
    const relink = relinker();
    for (const j of [...asm.joints]) {
      const na = map.get(j.a.path[0]);
      const nb = map.get(j.b.path[0]);
      if (na && nb) {
        asm.joints.push({
          ...clone(j),
          id: newId('j'),
          ...relink(j.link),
          a: { path: [na, ...j.a.path.slice(1)] },
          b: { path: [nb, ...j.b.path.slice(1)] },
        });
      }
    }
  });
  return { project: p, newIds: [...map.values()] };
}

/** "Name 2", "Name 3"… — the first name no component uses yet. */
function nextComponentName(p: Project, name: string): string {
  const base = name.replace(/\s+\d+$/, '');
  const used = new Set(Object.values(p.definitions).map((d) => d.name));
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
}

/**
 * Deep copy of a component definition (docs/DESIGN.md §3 "Make unique"): the
 * component and every component / part inside it get new definitions, so
 * editing the copy never changes the original. Sharing *inside* the copy is
 * kept (a stool's four identical legs stay one leg component in the copy).
 * Instance ids are kept, so joint paths inside stay valid.
 */
function copyDefinitionDeep(p: Project, defId: string, copies = new Map<string, string>()): string {
  const done = copies.get(defId);
  if (done) return done;
  const def = p.definitions[defId];
  if (!def) return defId;
  if (def.kind === 'part') {
    const c: PartDef = { ...clone(def), id: newId('part') };
    p.definitions[c.id] = c;
    copies.set(defId, c.id);
    return c.id;
  }
  const c: AssemblyDef = { ...clone(def), id: newId('cmp'), name: def.isComponent ? nextComponentName(p, def.name) : def.name };
  copies.set(defId, c.id);
  p.definitions[c.id] = c;
  c.children = c.children.map((ch) => ({ ...ch, defId: copyDefinitionDeep(p, ch.defId, copies) }));
  return c.id;
}

/**
 * Make instances independent of every other copy: each gets its own deep copy
 * of its definition. Plain parts are already unique per instance.
 */
export function makeInstancesUnique(project: Project, assemblyId: string, ids: string[]): Project {
  return editAssembly(project, assemblyId, (asm, p) => {
    for (const inst of asm.children) {
      if (!ids.includes(inst.id) || p.definitions[inst.defId]?.kind !== 'assembly') continue;
      inst.defId = copyDefinitionDeep(p, inst.defId);
    }
  });
}

/** Duplicate, then make the new copies unique (a new component, not another copy of the same one). */
export function duplicateInstancesUnique(
  project: Project,
  assemblyId: string,
  ids: string[],
  offset: Vec3,
): { project: Project; newIds: string[] } {
  const r = duplicateInstances(project, assemblyId, ids, offset);
  return { project: makeInstancesUnique(r.project, assemblyId, r.newIds), newIds: r.newIds };
}

export function addJoint(
  project: Project,
  assemblyId: string,
  type: JointType,
  a: PartRef,
  b: PartRef,
  params: JointParams,
  link?: string,
): { project: Project; jointId: string } {
  const joint: Joint = { id: newId('j'), type, a: clone(a), b: clone(b), params: clone(params), ...(link ? { link } : {}) };
  const p = editAssembly(project, assemblyId, (asm) => {
    asm.joints.push(joint);
  });
  return { project: p, jointId: joint.id };
}

export function updateJoint(project: Project, assemblyId: string, jointId: string, patch: Partial<Omit<Joint, 'id'>>): Project {
  return editAssembly(project, assemblyId, (asm) => {
    const j = asm.joints.find((x) => x.id === jointId);
    if (!j) return;
    // an undefined value removes that (optional) field
    for (const [k, v] of Object.entries(patch) as [keyof Joint, unknown][]) {
      if (v === undefined) delete (j as Partial<Joint>)[k];
      else Object.assign(j, { [k]: clone(v) });
    }
  });
}

export function removeJoint(project: Project, assemblyId: string, jointId: string): Project {
  return editAssembly(project, assemblyId, (asm) => {
    asm.joints = asm.joints.filter((j) => j.id !== jointId);
  });
}

/** The joint and every joint made together with it (same link), in list order. */
export function linkedJoints(asm: AssemblyDef, jointId: string): Joint[] {
  const j = asm.joints.find((x) => x.id === jointId);
  if (!j) return [];
  return j.link ? asm.joints.filter((x) => x.link === j.link) : [j];
}

/** Remove a joint together with the joints linked to it. */
export function removeLinkedJoints(project: Project, assemblyId: string, jointId: string): Project {
  const ids = new Set(linkedJoints(getAssembly(project, assemblyId), jointId).map((j) => j.id));
  return editAssembly(project, assemblyId, (asm) => {
    asm.joints = asm.joints.filter((j) => !ids.has(j.id));
  });
}

/** Fresh link ids for copied joints, so copies don't edit together with the originals. */
function relinker(): (link: string | undefined) => { link?: string } {
  const map = new Map<string, string>();
  return (link) => {
    if (!link) return {};
    if (!map.has(link)) map.set(link, newId('lnk'));
    return { link: map.get(link)! };
  };
}

/** Instances connected (transitively, via joints of this assembly) to the given ones. */
export function connectedInstances(project: Project, assemblyId: string, ids: string[]): string[] {
  const asm = getAssembly(project, assemblyId);
  const adj = new Map<string, Set<string>>();
  const link = (x: string, y: string) => {
    if (!adj.has(x)) adj.set(x, new Set());
    adj.get(x)!.add(y);
  };
  for (const j of asm.joints) {
    link(j.a.path[0], j.b.path[0]);
    link(j.b.path[0], j.a.path[0]);
  }
  const seen = new Set(ids);
  const stack = [...ids];
  while (stack.length) {
    const x = stack.pop()!;
    for (const y of adj.get(x) ?? []) {
      if (seen.has(y)) continue;
      seen.add(y);
      stack.push(y);
    }
  }
  return [...seen];
}

/** Turn selected instances of an assembly into a new reusable component. */
export function makeComponent(
  project: Project,
  assemblyId: string,
  ids: string[],
  name: string,
): { project: Project; instanceId: string; defId: string } {
  const set = new Set(ids);
  const bb = unionBoxes(ids.flatMap((id) => leavesOfInstance(project, assemblyId, id).map(leafAABB)));
  if (!bb || !ids.length) throw new Error('Nothing selected');
  const origin: Vec3 = roundVec([(bb.min[0] + bb.max[0]) / 2, bb.min[1], (bb.min[2] + bb.max[2]) / 2], 0.5);
  const def: AssemblyDef = { kind: 'assembly', id: newId('cmp'), name, children: [], joints: [], isComponent: true };
  const inst: Instance = { id: newId('i'), defId: def.id, position: origin, rotation: IDENTITY_QUAT };
  const p = editAssembly(project, assemblyId, (asm, p) => {
    const keep: Instance[] = [];
    for (const c of asm.children) {
      if (set.has(c.id)) {
        def.children.push({ ...c, position: roundVec([c.position[0] - origin[0], c.position[1] - origin[1], c.position[2] - origin[2]]) });
      } else keep.push(c);
    }
    // place the new instance where the first selected child was, to keep outliner order stable
    const firstIdx = asm.children.findIndex((c) => set.has(c.id));
    keep.splice(Math.min(firstIdx, keep.length), 0, inst);
    asm.children = keep;
    const remaining: Joint[] = [];
    for (const j of asm.joints) {
      const aIn = set.has(j.a.path[0]);
      const bIn = set.has(j.b.path[0]);
      if (aIn && bIn) def.joints.push(j);
      else if (aIn) remaining.push({ ...j, a: { path: [inst.id, ...j.a.path] } });
      else if (bIn) remaining.push({ ...j, b: { path: [inst.id, ...j.b.path] } });
      else remaining.push(j);
    }
    asm.joints = remaining;
    p.definitions[def.id] = def;
  });
  return { project: p, instanceId: inst.id, defId: def.id };
}

/** Replace a component instance by copies of its children (definition stays in the library). */
export function explodeInstance(project: Project, assemblyId: string, instanceId: string): { project: Project; newIds: string[] } {
  const asm0 = getAssembly(project, assemblyId);
  const inst0 = asm0.children.find((c) => c.id === instanceId);
  const def0 = inst0 && project.definitions[inst0.defId];
  if (!inst0 || !def0 || def0.kind !== 'assembly') return { project, newIds: [] };
  const map = new Map<string, string>();
  const p = editAssembly(project, assemblyId, (asm, p) => {
    const def = getAssembly(p, def0.id);
    const M = instanceMatrix(inst0);
    const added: Instance[] = def.children.map((c) => {
      const id = newId('i');
      map.set(c.id, id);
      let defId = c.defId;
      // parts are copied so the exploded pieces are independent from the component definition
      const cd = p.definitions[c.defId];
      if (cd?.kind === 'part') {
        const copy: PartDef = { ...cd, id: newId('part') };
        p.definitions[copy.id] = copy;
        defId = copy.id;
      }
      return { ...clone(c), id, defId, ...decompose(M.clone().multiply(instanceMatrix(c))) };
    });
    const idx = asm.children.findIndex((c) => c.id === instanceId);
    asm.children.splice(idx, 1, ...added);
    const remap = (r: PartRef): PartRef => ({ path: [map.get(r.path[0]) ?? r.path[0], ...r.path.slice(1)] });
    const relink = relinker();
    for (const j of def.joints) asm.joints.push({ ...clone(j), id: newId('j'), ...relink(j.link), a: remap(j.a), b: remap(j.b) });
    const lift = (r: PartRef): PartRef => (r.path[0] === instanceId ? remap({ path: r.path.slice(1) }) : r);
    asm.joints = asm.joints.map((j) => ({ ...j, a: lift(j.a), b: lift(j.b) }));
  });
  return { project: gcDefinitions(p), newIds: [...map.values()] };
}

/** Delete a component definition from the library (only if unused). */
export function deleteComponentDef(project: Project, defId: string): Project {
  if (countUsages(project, defId) > 0) return project;
  const p = clone(project);
  const d = p.definitions[defId];
  if (d && d.kind === 'assembly') d.isComponent = false;
  return touch(gcDefinitions(p));
}

export function countUsages(project: Project, defId: string): number {
  let n = 0;
  for (const d of Object.values(project.definitions)) if (d.kind === 'assembly') for (const c of d.children) if (c.defId === defId) n++;
  return n;
}

/** Remove definitions not reachable from the root or from any library component. */
export function gcDefinitions(project: Project): Project {
  const keep = new Set<string>();
  const visit = (id: string) => {
    if (keep.has(id)) return;
    const d: Definition | undefined = project.definitions[id];
    if (!d) return;
    keep.add(id);
    if (d.kind === 'assembly') d.children.forEach((c) => visit(c.defId));
  };
  visit(project.rootId);
  for (const d of Object.values(project.definitions)) if (d.kind === 'assembly' && d.isComponent) visit(d.id);
  if (keep.size === Object.keys(project.definitions).length) return project;
  const definitions: Record<string, Definition> = {};
  for (const id of keep) definitions[id] = project.definitions[id];
  return { ...project, definitions };
}

/** Move an instance by a vector expressed in its parent assembly frame. */
export function translateInstance(project: Project, assemblyId: string, id: string, delta: Vec3): Project {
  const asm = getAssembly(project, assemblyId);
  const inst = asm.children.find((c) => c.id === id);
  if (!inst) return project;
  return setTransforms(project, assemblyId, [
    { id, position: [inst.position[0] + delta[0], inst.position[1] + delta[1], inst.position[2] + delta[2]] },
  ]);
}

export function rotationFromEulerDeg(deg: Vec3): Quat {
  const q = new Quaternion().setFromEuler(new Euler(...(deg.map((d) => (d * Math.PI) / 180) as Vec3), 'XYZ'));
  return cleanQuat([q.x, q.y, q.z, q.w]);
}

export function eulerDegFromQuat(q: Quat): Vec3 {
  const e = new Euler().setFromQuaternion(new Quaternion(...q), 'XYZ');
  return [e.x, e.y, e.z].map((r) => Math.round(((r * 180) / Math.PI) * 100) / 100 + 0) as Vec3;
}
