import { Matrix4, Quaternion, Vector3 } from 'three';
import type { AssemblyDef, Box3, Definition, Instance, PartDef, Project, Quat, Vec3 } from './types';

export const IDENTITY_QUAT: Quat = [0, 0, 0, 1];

export function instanceMatrix(inst: Pick<Instance, 'position' | 'rotation'>): Matrix4 {
  return new Matrix4().compose(
    new Vector3(...inst.position),
    new Quaternion(...inst.rotation),
    new Vector3(1, 1, 1),
  );
}

export function decompose(m: Matrix4): { position: Vec3; rotation: Quat } {
  const p = new Vector3();
  const q = new Quaternion();
  const s = new Vector3();
  m.decompose(p, q, s);
  return { position: roundVec([p.x, p.y, p.z]), rotation: cleanQuat([q.x, q.y, q.z, q.w]) };
}

export function roundVec(v: Vec3, step = 1e-4): Vec3 {
  return v.map((x) => Math.round(x / step) * step + 0) as Vec3;
}

/** Snap quaternion components very close to canonical values to avoid drift after many 90° rotations. */
export function cleanQuat(q: Quat): Quat {
  const canon = [0, 0.5, Math.SQRT1_2, 1];
  const out = q.map((c) => {
    for (const v of canon) {
      if (Math.abs(Math.abs(c) - v) < 1e-6) return Math.sign(c) * v + 0;
    }
    return c;
  }) as Quat;
  const len = Math.hypot(...out);
  return out.map((c) => c / len) as Quat;
}

export function partSize(def: PartDef): Vec3 {
  return [def.length, def.thickness, def.width];
}

export function getDef(project: Project, id: string): Definition {
  const d = project.definitions[id];
  if (!d) throw new Error(`Missing definition ${id}`);
  return d;
}

export function getAssembly(project: Project, id: string): AssemblyDef {
  const d = getDef(project, id);
  if (d.kind !== 'assembly') throw new Error(`Definition ${id} is not an assembly`);
  return d;
}

/** A leaf part placed somewhere below an assembly. */
export interface LeafBox {
  /** instance path relative to the assembly flattenLeaves started at */
  path: string[];
  defId: string;
  def: PartDef;
  size: Vec3;
  /** part local → assembly frame */
  matrix: Matrix4;
}

export function flattenLeaves(
  project: Project,
  assemblyId: string,
  parent: Matrix4 = new Matrix4(),
  prefix: string[] = [],
  overrides?: Map<string, Matrix4>,
  out: LeafBox[] = [],
): LeafBox[] {
  const asm = getAssembly(project, assemblyId);
  for (const inst of asm.children) {
    const local = (prefix.length === 0 && overrides?.get(inst.id)) || instanceMatrix(inst);
    const m = parent.clone().multiply(local);
    const def = project.definitions[inst.defId];
    if (!def) continue;
    const path = [...prefix, inst.id];
    if (def.kind === 'part') {
      out.push({ path, defId: def.id, def, size: partSize(def), matrix: m });
    } else {
      flattenLeaves(project, def.id, m, path, undefined, out);
    }
  }
  return out;
}

/** Leaves of one instance (in the frame of the assembly that holds it). */
export function leavesOfInstance(project: Project, assemblyId: string, instanceId: string, matrix?: Matrix4): LeafBox[] {
  const asm = getAssembly(project, assemblyId);
  const inst = asm.children.find((c) => c.id === instanceId);
  if (!inst) return [];
  const m = matrix ?? instanceMatrix(inst);
  const def = project.definitions[inst.defId];
  if (!def) return [];
  if (def.kind === 'part') return [{ path: [inst.id], defId: def.id, def, size: partSize(def), matrix: m }];
  return flattenLeaves(project, def.id, m, [inst.id]);
}

/** Resolve an instance path inside an assembly to the leaf's matrix in that assembly's frame. */
export function resolvePath(
  project: Project,
  assemblyId: string,
  path: string[],
): { matrix: Matrix4; def: PartDef } | null {
  let asm: Definition = getAssembly(project, assemblyId);
  const m = new Matrix4();
  for (const id of path) {
    if (asm.kind !== 'assembly') return null;
    const inst: Instance | undefined = asm.children.find((c) => c.id === id);
    if (!inst) return null;
    m.multiply(instanceMatrix(inst));
    const next: Definition | undefined = project.definitions[inst.defId];
    if (!next) return null;
    asm = next;
  }
  return asm.kind === 'part' ? { matrix: m, def: asm } : null;
}

/**
 * Walk a context path (instance ids starting at the root) and return the assembly
 * that is being edited plus its world matrix.
 */
export function resolveContext(project: Project, contextPath: string[]): { assemblyId: string; matrix: Matrix4 } {
  let asmId = project.rootId;
  const m = new Matrix4();
  for (const id of contextPath) {
    const asm = getAssembly(project, asmId);
    const inst = asm.children.find((c) => c.id === id);
    if (!inst) break;
    const def = project.definitions[inst.defId];
    if (!def || def.kind !== 'assembly') break;
    m.multiply(instanceMatrix(inst));
    asmId = def.id;
  }
  return { assemblyId: asmId, matrix: m };
}

export function boxCorners(size: Vec3): Vector3[] {
  const [x, y, z] = size.map((s) => s / 2);
  const out: Vector3[] = [];
  for (const sx of [-x, x]) for (const sy of [-y, y]) for (const sz of [-z, z]) out.push(new Vector3(sx, sy, sz));
  return out;
}

export function transformBox(box: Box3, m: Matrix4): Box3 {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [box.min[0], box.max[0]])
    for (const y of [box.min[1], box.max[1]])
      for (const z of [box.min[2], box.max[2]]) {
        const v = new Vector3(x, y, z).applyMatrix4(m);
        const a = [v.x, v.y, v.z];
        for (let i = 0; i < 3; i++) {
          min[i] = Math.min(min[i], a[i]);
          max[i] = Math.max(max[i], a[i]);
        }
      }
  return { min, max };
}

export function centeredBox(size: Vec3): Box3 {
  return { min: [-size[0] / 2, -size[1] / 2, -size[2] / 2], max: [size[0] / 2, size[1] / 2, size[2] / 2] };
}

/** Axis-aligned bounding box of a leaf in its parent frame. */
export function leafAABB(leaf: Pick<LeafBox, 'size' | 'matrix'>): Box3 {
  return transformBox(centeredBox(leaf.size), leaf.matrix);
}

export function unionBoxes(boxes: Box3[]): Box3 | null {
  if (!boxes.length) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], b.min[i]);
      max[i] = Math.max(max[i], b.max[i]);
    }
  return { min, max };
}

/** True when the rotation part of m only permutes / flips axes (all 90° multiples). */
export function isAxisAligned(m: Matrix4, tol = 1e-3): boolean {
  const e = m.elements;
  const cols = [
    [e[0], e[1], e[2]],
    [e[4], e[5], e[6]],
    [e[8], e[9], e[10]],
  ];
  for (const c of cols) {
    let ones = 0;
    for (const v of c) {
      if (Math.abs(Math.abs(v) - 1) < tol) ones++;
      else if (Math.abs(v) > tol) return false;
    }
    if (ones !== 1) return false;
  }
  return true;
}

/** Matrix that maps B's local frame into A's local frame. */
export function relativeMatrix(aMatrix: Matrix4, bMatrix: Matrix4): Matrix4 {
  return aMatrix.clone().invert().multiply(bMatrix);
}

export function boxSize(b: Box3): Vec3 {
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
}

export function boxCenter(b: Box3): Vec3 {
  return [(b.max[0] + b.min[0]) / 2, (b.max[1] + b.min[1]) / 2, (b.max[2] + b.min[2]) / 2];
}

/** Does any path in `paths` start with `prefix`? */
export function pathStartsWith(path: string[], prefix: string[]): boolean {
  if (prefix.length > path.length) return false;
  return prefix.every((p, i) => path[i] === p);
}
