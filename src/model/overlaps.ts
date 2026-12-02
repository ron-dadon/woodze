/**
 * Parts passing through each other. Contacts (contacts.ts) only look at parts
 * that are square to each other; this catches any two boxes that interpenetrate,
 * at any angle (separating-axis test on oriented boxes).
 *
 * An overlap is fine when the two parts are joined to each other (a half lap
 * crosses on purpose); otherwise it's a mistake worth showing.
 */
import { Matrix4, Vector3 } from 'three';
import type { Project, Vec3 } from './types';
import { flattenLeaves, getAssembly, type LeafBox } from './geometry';
import { CONTACT_EPS } from './contacts';

/**
 * Do two boxes (centred, `size`, placed by `m`) interpenetrate by more than
 * `eps`? Boxes that only touch face to face do not count.
 */
export function boxesPenetrate(sizeA: Vec3, mA: Matrix4, sizeB: Vec3, mB: Matrix4, eps = CONTACT_EPS): boolean {
  const axes = (m: Matrix4) => {
    const x = new Vector3();
    const y = new Vector3();
    const z = new Vector3();
    m.extractBasis(x, y, z);
    return [x.normalize(), y.normalize(), z.normalize()];
  };
  const uA = axes(mA);
  const uB = axes(mB);
  const eA = sizeA.map((s) => s / 2);
  const eB = sizeB.map((s) => s / 2);
  const d = new Vector3().setFromMatrixPosition(mB).sub(new Vector3().setFromMatrixPosition(mA));
  const candidates: Vector3[] = [...uA, ...uB];
  for (const a of uA)
    for (const b of uB) {
      const c = new Vector3().crossVectors(a, b);
      // parallel edges give no new axis
      if (c.lengthSq() > 1e-10) candidates.push(c.normalize());
    }
  for (const L of candidates) {
    const rA = eA[0] * Math.abs(uA[0].dot(L)) + eA[1] * Math.abs(uA[1].dot(L)) + eA[2] * Math.abs(uA[2].dot(L));
    const rB = eB[0] * Math.abs(uB[0].dot(L)) + eB[1] * Math.abs(uB[1].dot(L)) + eB[2] * Math.abs(uB[2].dot(L));
    if (Math.abs(d.dot(L)) >= rA + rB - eps) return false; // separated (or only touching) along L
  }
  return true;
}

export interface PartOverlap {
  /** leaf paths, relative to the assembly that was searched */
  a: string[];
  b: string[];
}

const samePath = (x: string[], y: string[]) => x.length === y.length && x.every((s, i) => s === y[i]);

/** Leaf pairs joined to each other at this assembly level (either order). */
function isJoined(joints: { a: { path: string[] }; b: { path: string[] } }[], a: string[], b: string[]) {
  return joints.some((j) => (samePath(j.a.path, a) && samePath(j.b.path, b)) || (samePath(j.a.path, b) && samePath(j.b.path, a)));
}

/** Rough bounding sphere test before the exact one. */
function farApart(a: LeafBox, b: LeafBox) {
  const r = (s: Vec3) => Math.hypot(s[0], s[1], s[2]) / 2;
  const pa = new Vector3().setFromMatrixPosition(a.matrix);
  const pb = new Vector3().setFromMatrixPosition(b.matrix);
  return pa.distanceTo(pb) > r(a.size) + r(b.size);
}

/**
 * Unjoined overlaps between different children of one assembly (not inside
 * them: each component's own parts are checked at its own level).
 */
export function findOverlaps(project: Project, assemblyId: string): PartOverlap[] {
  const asm = getAssembly(project, assemblyId);
  const leaves = flattenLeaves(project, assemblyId);
  const out: PartOverlap[] = [];
  for (let i = 0; i < leaves.length; i++)
    for (let k = i + 1; k < leaves.length; k++) {
      const a = leaves[i];
      const b = leaves[k];
      if (a.path[0] === b.path[0]) continue;
      if (farApart(a, b)) continue;
      if (!boxesPenetrate(a.size, a.matrix, b.size, b.matrix)) continue;
      if (isJoined(asm.joints, a.path, b.path)) continue;
      out.push({ a: a.path, b: b.path });
    }
  return out;
}

/**
 * Unjoined overlaps at every level below `assemblyId`, with full leaf paths
 * from it. A component used twice is checked once and reported per copy.
 */
export function findOverlapsDeep(project: Project, assemblyId: string): PartOverlap[] {
  const cache = new Map<string, PartOverlap[]>();
  const local = (id: string) => {
    let r = cache.get(id);
    if (!r) cache.set(id, (r = findOverlaps(project, id)));
    return r;
  };
  const out: PartOverlap[] = [];
  const walk = (asmId: string, prefix: string[], depth: number) => {
    if (depth > 32) return; // cycle guard
    for (const o of local(asmId)) out.push({ a: [...prefix, ...o.a], b: [...prefix, ...o.b] });
    for (const c of getAssembly(project, asmId).children) {
      const def = project.definitions[c.defId];
      if (def?.kind === 'assembly') walk(def.id, [...prefix, c.id], depth + 1);
    }
  };
  walk(assemblyId, [], 0);
  return out;
}

/** Children of the assembly that `id` passes through without being joined to them. */
export function overlappingInstances(project: Project, assemblyId: string, id: string): string[] {
  const hits = findOverlaps(project, assemblyId).filter((o) => o.a[0] === id || o.b[0] === id);
  return [...new Set(hits.map((o) => (o.a[0] === id ? o.b[0] : o.a[0])))];
}
