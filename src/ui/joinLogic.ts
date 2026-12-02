/**
 * Join workflow helpers shared by the Join dialog, the viewport preview and tests.
 */
import { Matrix3, Vector3 } from 'three';
import type { JointType, PartRef, Project, Vec3 } from '../model/types';
import { getAssembly, leavesOfInstance } from '../model/geometry';
import { applicableJoints, contextFor, JOINT_SPECS, makeContext, shouldSwap, suggestedJointType, type JointContext } from '../model/joints';
import { addJoint, jointGroup, translateInstances, updateJoint } from '../model/project';
import type { JoinRequest } from '../store/useStore';
import { recallJoin, recallParams, type JoinMemory } from '../model/joinMemory';
import { overlappingInstances } from '../model/overlaps';

export interface CandidatePair {
  a: PartRef;
  b: PartRef;
  label: string;
  score: number;
}

/** All leaf-part pairs between two context-level instances that touch or cross. */
export function candidatePairs(project: Project, asmId: string, instA: string, instB: string): CandidatePair[] {
  const la = leavesOfInstance(project, asmId, instA);
  const lb = leavesOfInstance(project, asmId, instB);
  const out: CandidatePair[] = [];
  for (const x of la)
    for (const y of lb) {
      const ctx = makeContext(x.def, x.matrix, y.def, y.matrix);
      if (!ctx.aligned) continue;
      const score = ctx.contact ? ctx.contact.area : ctx.overlap ? 1 : 0;
      if (!score) continue;
      let a: PartRef = { path: x.path };
      let b: PartRef = { path: y.path };
      let names = [x.def.name, y.def.name];
      if (shouldSwap(ctx)) {
        [a, b] = [b, a];
        names = [names[1], names[0]];
      }
      out.push({ a, b, label: `${names[0]} ↔ ${names[1]}`, score });
    }
  return out.sort((p, q) => q.score - p.score);
}

/** Build a new join request for two selected instances (null if they don't touch). */
export function newJoinRequest(project: Project, asmId: string, instA: string, instB: string, memory: JoinMemory | null = null): JoinRequest | null {
  const pair = candidatePairs(project, asmId, instA, instB)[0];
  if (!pair) return null;
  const ctx = contextFor(project, asmId, pair.a, pair.b)!;
  return { instA, instB, a: pair.a, b: pair.b, ...recallJoin(memory, ctx) };
}

export function requestContext(project: Project, asmId: string, req: Pick<JoinRequest, 'a' | 'b'>): JointContext | null {
  return contextFor(project, asmId, req.a, req.b);
}

export function jointOptions(ctx: JointContext) {
  return applicableJoints(ctx);
}

/** Translation of B's top instance (assembly frame) required by the joint when created (half lap). */
function creationMove(project: Project, asmId: string, req: JoinRequest): Vec3 | null {
  if (req.jointId) return null;
  const ctx = contextFor(project, asmId, req.a, req.b);
  const spec = JOINT_SPECS[req.type];
  if (!ctx || !spec.moveB) return null;
  const m = spec.moveB(ctx, req.params);
  if (!m) return null;
  const v = new Vector3(...m).applyMatrix3(new Matrix3().setFromMatrix4(ctx.aMatrix));
  return [v.x, v.y, v.z];
}

/** Apply a join request to a project (create or update the joint). */
export function applyJoinRequest(project: Project, asmId: string, req: JoinRequest): Project {
  if (req.jointId) {
    return updateJoint(project, asmId, req.jointId, { type: req.type, a: req.a, b: req.b, params: req.params });
  }
  let p = project;
  const mv = creationMove(p, asmId, req);
  if (mv) {
    // seat B — together with everything already joined to it (unless that
    // group already includes A, then the parts are already fixed together)
    const group = jointGroup(p, asmId, [req.b.path[0]]);
    if (!group.includes(req.a.path[0])) p = translateInstances(p, asmId, group, mv);
  }
  return addJoint(p, asmId, req.type, req.a, req.b, req.params).project;
}

export function swapRequest(project: Project, asmId: string, req: JoinRequest, keepType = true, memory: JoinMemory | null = null): JoinRequest {
  const swapped = { ...req, a: req.b, b: req.a };
  const ctx = contextFor(project, asmId, swapped.a, swapped.b);
  if (!ctx) return swapped;
  const type: JointType = keepType && !JOINT_SPECS[req.type].applicable(ctx) ? req.type : suggestedJointType(ctx);
  return { ...swapped, type, params: recallParams(memory, type, ctx) };
}

export function instanceLabel(project: Project, asmId: string, id: string): string {
  const inst = getAssembly(project, asmId).children.find((c) => c.id === id);
  if (!inst) return '?';
  return inst.name ?? project.definitions[inst.defId]?.name ?? '?';
}

export type PairState =
  /** at least one joint already connects them */
  | 'joined'
  /** faces touch: ready to join */
  | 'touching'
  /** square to each other and crossing: only a half lap (or moving them) fixes it */
  | 'crossing'
  /** passing through each other at an angle: nothing to join, move them apart */
  | 'overlapping'
  | 'apart';

export interface PairStatus {
  state: PairState;
  /** joints between the two (ids, at this assembly level) */
  jointIds: string[];
}

/** How two context-level instances relate, for the selection bar and inspector. */
export function pairStatus(project: Project, asmId: string, instA: string, instB: string): PairStatus {
  const jointIds = getAssembly(project, asmId)
    .joints.filter((j) => (j.a.path[0] === instA && j.b.path[0] === instB) || (j.a.path[0] === instB && j.b.path[0] === instA))
    .map((j) => j.id);
  if (jointIds.length) return { state: 'joined', jointIds };
  const pairs = candidatePairs(project, asmId, instA, instB);
  const touching = pairs.some((p) => contextFor(project, asmId, p.a, p.b)?.contact);
  if (touching) return { state: 'touching', jointIds };
  if (pairs.length) return { state: 'crossing', jointIds };
  if (overlappingInstances(project, asmId, instA).includes(instB)) return { state: 'overlapping', jointIds };
  return { state: 'apart', jointIds };
}
