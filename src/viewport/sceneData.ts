/**
 * Turns the project into flat render data: leaf parts with world matrices,
 * joint cuts / additions per part, fasteners. Pure — no React.
 */
import { Matrix4, Vector3 } from 'three';
import type { Box3, Joint, PartDef, Project, Vec3 } from '../model/types';
import { getAssembly, instanceMatrix } from '../model/geometry';
import { evaluateJoint, type Fastener } from '../model/joints';
import type { DragState } from '../store/useStore';

export interface RenderLeaf {
  key: string;
  /** instance path from the root */
  path: string[];
  def: PartDef;
  world: Matrix4;
  cuts: Box3[];
  adds: Box3[];
  /** id of the context-level instance this leaf belongs to (null if outside the edit context) */
  target: string | null;
}

export interface RenderFastener {
  key: string;
  fastener: Fastener;
  /** world matrix of part A (fastener coordinates are in A's frame) */
  world: Matrix4;
  /** the joint it belongs to (id within its assembly) */
  jointId: string;
  /** hits another fastener (see findFastenerClashes) */
  clash?: boolean;
}

/** Two fasteners that run into each other. */
export interface FastenerClash {
  a: string;
  b: string;
  jointA: string;
  jointB: string;
  /** midpoint of the closest approach, world */
  point: Vec3;
}

export interface JointStatus {
  joint: Joint;
  assemblyId: string;
  ok: boolean;
  reason?: string;
  /** fasteners of this joint that hit other fasteners */
  clashes: number;
}

export interface SceneData {
  leaves: RenderLeaf[];
  fasteners: RenderFastener[];
  joints: JointStatus[];
  clashes: FastenerClash[];
}

const keyOf = (path: string[]) => path.join('/');

export function buildSceneData(project: Project, contextPath: string[], drag: DragState | null): SceneData {
  const leaves: RenderLeaf[] = [];
  const pending: { asmId: string; prefix: string[]; joint: Joint }[] = [];
  const ctxKey = keyOf(contextPath);
  const dragIds = new Set(drag?.ids ?? []);
  const dragM = drag ? new Matrix4().makeTranslation(...drag.delta) : null;

  const walk = (asmId: string, prefix: string[], parent: Matrix4, target: string | null, depth: number) => {
    if (depth > 32) return; // cycle guard
    const asm = getAssembly(project, asmId);
    const isContext = keyOf(prefix) === ctxKey;
    for (const j of asm.joints) pending.push({ asmId, prefix, joint: j });
    for (const inst of asm.children) {
      const def = project.definitions[inst.defId];
      if (!def) continue;
      let local = instanceMatrix(inst);
      if (isContext && dragM && dragIds.has(inst.id)) local = dragM.clone().multiply(local);
      const world = parent.clone().multiply(local);
      const path = [...prefix, inst.id];
      const t = isContext ? inst.id : target;
      if (def.kind === 'part') leaves.push({ key: keyOf(path), path, def, world, cuts: [], adds: [], target: t });
      else walk(def.id, path, world, t, depth + 1);
    }
  };
  walk(project.rootId, [], new Matrix4(), null, 0);

  const byKey = new Map(leaves.map((l) => [l.key, l]));
  const fasteners: RenderFastener[] = [];
  const joints: JointStatus[] = [];
  for (const { asmId, prefix, joint } of pending) {
    const ev = evaluateJoint(project, asmId, joint);
    const isContextJoint = keyOf(prefix) === ctxKey;
    if (isContextJoint) joints.push({ joint, assemblyId: asmId, ok: ev.ok, reason: ev.ok ? undefined : ev.reason, clashes: 0 });
    if (!ev.ok) continue;
    const la = byKey.get(keyOf([...prefix, ...joint.a.path]));
    const lb = byKey.get(keyOf([...prefix, ...joint.b.path]));
    if (la) {
      la.cuts.push(...ev.features.cutsA);
      la.adds.push(...ev.features.addsA);
      ev.features.fasteners.forEach((f, i) =>
        fasteners.push({ key: `${keyOf(prefix)}:${joint.id}:${i}`, fastener: f, world: la.world, jointId: joint.id }),
      );
    }
    if (lb) {
      lb.cuts.push(...ev.features.cutsB);
      lb.adds.push(...ev.features.addsB);
    }
  }
  const clashes = findFastenerClashes(fasteners);
  const hit = new Set(clashes.flatMap((c) => [c.a, c.b]));
  for (const f of fasteners) if (hit.has(f.key)) f.clash = true;
  for (const j of joints) j.clashes = fasteners.filter((f) => f.clash && f.jointId === j.joint.id).length;
  return { leaves, fasteners, joints, clashes };
}

/** Allowed overlap before two fasteners count as hitting (mm): rounding noise only. */
const CLASH_EPS = 0.1;

/**
 * Fasteners (screws, nails, dowels) that run into each other — e.g. a new
 * joint's screws driven into the screws of an earlier joint. Each fastener is
 * a rod (its axis segment plus its radius); two hit when their axes pass
 * closer than the sum of the radii. docs/DESIGN.md §6 "Hardware clashes".
 */
export function findFastenerClashes(fasteners: RenderFastener[]): FastenerClash[] {
  const rods = fasteners.map((f) => {
    const s = new Vector3(...f.fastener.start).applyMatrix4(f.world);
    const e = new Vector3(...f.fastener.end).applyMatrix4(f.world);
    const r = f.fastener.diameter / 2;
    const min = s.clone().min(e).subScalar(r);
    const max = s.clone().max(e).addScalar(r);
    return { f, s, e, r, min, max };
  });
  const out: FastenerClash[] = [];
  for (let i = 0; i < rods.length; i++)
    for (let j = i + 1; j < rods.length; j++) {
      const a = rods[i];
      const b = rods[j];
      if (a.min.x > b.max.x || b.min.x > a.max.x || a.min.y > b.max.y || b.min.y > a.max.y || a.min.z > b.max.z || b.min.z > a.max.z) continue;
      const [pa, pb] = closestPoints(a.s, a.e, b.s, b.e);
      if (pa.distanceTo(pb) < a.r + b.r - CLASH_EPS) {
        const m = pa.add(pb).multiplyScalar(0.5);
        out.push({ a: a.f.key, b: b.f.key, jointA: a.f.jointId, jointB: b.f.jointId, point: [m.x, m.y, m.z] });
      }
    }
  return out;
}

/** Closest points between segments p1–q1 and p2–q2 (Ericson, Real-Time Collision Detection 5.1.9). */
export function closestPoints(p1: Vector3, q1: Vector3, p2: Vector3, q2: Vector3): [Vector3, Vector3] {
  const d1 = q1.clone().sub(p1);
  const d2 = q2.clone().sub(p2);
  const r = p1.clone().sub(p2);
  const a = d1.dot(d1);
  const e = d2.dot(d2);
  const f = d2.dot(r);
  let s = 0;
  let t = 0;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  if (a <= 1e-12 && e <= 1e-12) return [p1.clone(), p2.clone()];
  if (a <= 1e-12) t = clamp(f / e);
  else {
    const c = d1.dot(r);
    if (e <= 1e-12) s = clamp(-c / a);
    else {
      const b = d1.dot(d2);
      const denom = a * e - b * b;
      s = denom > 1e-12 ? clamp((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a);
      }
    }
  }
  return [p1.clone().addScaledVector(d1, s), p2.clone().addScaledVector(d2, t)];
}
