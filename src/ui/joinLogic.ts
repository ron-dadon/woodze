/**
 * Join workflow helpers shared by the Join dialog, the viewport preview and tests.
 */
import { Matrix3, Vector3 } from 'three';
import type { JointType, PartRef, Project, Vec3 } from '../model/types';
import { getAssembly, leavesOfInstance } from '../model/geometry';
import { applicableJoints, contextFor, JOINT_SPECS, makeContext, shouldSwap, suggestedJointType, type JointContext } from '../model/joints';
import type { AssemblyDef, JointParams } from '../model/types';
import { addJoint, jointGroup, linkedJoints, removeJoint, translateInstances, updateJoint } from '../model/project';
import { newId } from '../model/ids';
import type { JoinPair, JoinRequest } from '../store/useStore';
import { recallJoin, recallParams, rememberJoin, type JoinMemory } from '../model/joinMemory';
import { overlappingInstances } from '../model/overlaps';
import { displayName, pathLabel } from '../model/names';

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
      let names = [pathLabel(project, asmId, x.path), pathLabel(project, asmId, y.path)];
      if (shouldSwap(ctx)) {
        [a, b] = [b, a];
        names = [names[1], names[0]];
      }
      out.push({ a, b, label: `${names[0]} ↔ ${names[1]}`, score });
    }
  return out.sort((p, q) => q.score - p.score);
}

/** Same two parts, either way round. */
export function pairKey(p: JoinPair): string {
  return [p.a.path.join('/'), p.b.path.join('/')].sort().join('|');
}

/** Pairs already joined at this level, except by the joints in `skip`. */
function joinedKeys(asm: AssemblyDef, skip: Set<string> = new Set()): Set<string> {
  return new Set(asm.joints.filter((j) => !skip.has(j.id)).map(pairKey));
}

/** Leaf pairs between the two instances whose faces touch (not just crossing). */
function touchingPairs(project: Project, asmId: string, instA: string, instB: string): CandidatePair[] {
  return candidatePairs(project, asmId, instA, instB).filter((p) => contextFor(project, asmId, p.a, p.b)?.contact);
}

/** Touching pairs between the two instances that no joint connects yet. */
export function freePairs(project: Project, asmId: string, instA: string, instB: string): CandidatePair[] {
  const joined = joinedKeys(getAssembly(project, asmId));
  return touchingPairs(project, asmId, instA, instB).filter((p) => !joined.has(pairKey(p)));
}

/**
 * A new join over candidate pairs (best first): every touching pair not joined
 * yet gets the joint, so a back panel is nailed to all the parts of a box it
 * touches in one go. With none free, the best pair gets another joint (or a
 * half lap where they cross).
 */
function requestFromPairs(
  project: Project,
  asmId: string,
  all: CandidatePair[],
  memory: JoinMemory | null,
  /** which free pairs start switched on (default: all) */
  on: (p: CandidatePair) => boolean = () => true,
): JoinRequest | null {
  if (!all.length) return null;
  const joined = joinedKeys(getAssembly(project, asmId));
  const free = all.filter((p) => !joined.has(pairKey(p)) && contextFor(project, asmId, p.a, p.b)?.contact);
  const pair = free.find(on) ?? free[0] ?? all[0];
  const ctx = contextFor(project, asmId, pair.a, pair.b)!;
  const also = free.filter((p) => p !== pair && on(p)).map(({ a, b }) => ({ a, b }));
  // everything touching and free is offered in the panel, also once switched off
  const offered = free.map(({ a, b }) => ({ a, b }));
  return {
    instA: pair.a.path[0],
    instB: pair.b.path[0],
    a: pair.a,
    b: pair.b,
    ...recallJoin(memory, ctx),
    ...(also.length ? { also } : {}),
    ...(offered.length > 1 ? { offered } : {}),
  };
}

/** Free (touching, unjoined) pairs first, each group best first. */
const byFree = (project: Project, asmId: string, pairs: CandidatePair[]) => {
  const joined = joinedKeys(getAssembly(project, asmId));
  const free = (p: CandidatePair) => !joined.has(pairKey(p)) && !!contextFor(project, asmId, p.a, p.b)?.contact;
  return [...pairs.filter(free).sort((p, q) => q.score - p.score), ...pairs.filter((p) => !free(p)).sort((p, q) => q.score - p.score)];
};

/**
 * Build a new join request for two selected instances (null if they don't touch).
 * When one is a component, every part of it that touches the other gets the joint.
 */
export function newJoinRequest(project: Project, asmId: string, instA: string, instB: string, memory: JoinMemory | null = null): JoinRequest | null {
  return requestFromPairs(project, asmId, byFree(project, asmId, candidatePairs(project, asmId, instA, instB)), memory);
}

/**
 * Join for three or more selected instances: every touching, unjoined pair
 * among them (a back panel and the four loose parts of a box).
 */
export function newJoinRequestAmong(project: Project, asmId: string, ids: string[], memory: JoinMemory | null = null): JoinRequest | null {
  const all: CandidatePair[] = [];
  for (let i = 0; i < ids.length; i++) for (let k = i + 1; k < ids.length; k++) all.push(...candidatePairs(project, asmId, ids[i], ids[k]));
  // One piece touching all the others (a back panel on the loose parts of a
  // box) is what's being fastened: its pairs start on, the pairs among the
  // others (box corners) are offered switched off.
  const sorted = byFree(project, asmId, all);
  const freeTops = sorted.filter((p) => freePairs(project, asmId, p.a.path[0], p.b.path[0]).some((f) => pairKey(f) === pairKey(p)));
  const hub = ids.find((id) => ids.every((o) => o === id || freeTops.some((p) => [p.a.path[0], p.b.path[0]].includes(id) && [p.a.path[0], p.b.path[0]].includes(o))));
  const req = requestFromPairs(project, asmId, sorted, memory, hub ? (p) => p.a.path[0] === hub || p.b.path[0] === hub : undefined);
  // only a fresh joint for every free pair makes sense here (no "another joint" on a random pair)
  return req && freeCount(project, asmId, req) ? req : null;
}

/**
 * Join for one selected instance: it gets the joint with every part it
 * touches and isn't joined to yet. Null when nothing free touches it.
 */
export function newJoinRequestAround(project: Project, asmId: string, id: string, memory: JoinMemory | null = null): JoinRequest | null {
  const others = getAssembly(project, asmId).children.filter((c) => c.id !== id);
  const all = others.flatMap((c) => freePairs(project, asmId, id, c.id));
  return all.length ? requestFromPairs(project, asmId, byFree(project, asmId, all), memory) : null;
}

/** Pairs of the request that are touching and not joined yet. */
function freeCount(project: Project, asmId: string, req: JoinRequest): number {
  const joined = joinedKeys(getAssembly(project, asmId));
  return [req, ...(req.also ?? [])].filter((p) => !joined.has(pairKey(p)) && contextFor(project, asmId, p.a, p.b)?.contact).length;
}

/** Open an existing joint, with the joints made together with it, as a join request. */
export function editJoinRequest(project: Project, asmId: string, jointId: string): JoinRequest | null {
  const [j, ...rest] = orderedLinked(getAssembly(project, asmId), jointId);
  if (!j) return null;
  const also = rest.map(({ a, b }) => ({ a, b }));
  return { jointId: j.id, instA: j.a.path[0], instB: j.b.path[0], a: j.a, b: j.b, type: j.type, params: j.params, ...(also.length ? { also } : {}) };
}

/** Linked joints with `jointId` first. */
function orderedLinked(asm: AssemblyDef, jointId: string) {
  const all = linkedJoints(asm, jointId);
  return [...all.filter((j) => j.id === jointId), ...all.filter((j) => j.id !== jointId)];
}

export interface PairChoice extends JoinPair {
  label: string;
  /** part of the request (checked) */
  on: boolean;
  /** the pair whose settings the panel shows */
  primary: boolean;
}

/**
 * Touching pairs the join panel offers: the request's own pairs plus the other
 * touching, not yet joined pairs between the two instances.
 */
export function pairChoices(project: Project, asmId: string, req: JoinRequest): PairChoice[] {
  const asm = getAssembly(project, asmId);
  const mine = req.jointId ? new Set(linkedJoints(asm, req.jointId).map((j) => j.id)) : new Set<string>();
  const joined = joinedKeys(asm, mine);
  const label = (p: JoinPair) => `${pathLabel(project, asmId, p.a.path)} ↔ ${pathLabel(project, asmId, p.b.path)}`;
  const chosen: JoinPair[] = [{ a: req.a, b: req.b }, ...(req.also ?? [])];
  const keys = new Set(chosen.map(pairKey));
  const out: PairChoice[] = chosen.map((p, i) => ({ ...p, label: label(p), on: true, primary: i === 0 }));
  for (const p of [...(req.offered ?? []), ...touchingPairs(project, asmId, req.instA, req.instB)]) {
    const k = pairKey(p);
    if (keys.has(k) || joined.has(k)) continue;
    keys.add(k);
    out.push({ a: p.a, b: p.b, label: label(p), on: false, primary: false });
  }
  return out;
}

/** Tick / untick a pair in the request. Unticking the main pair hands its role (and changed settings) to the next one. */
export function togglePair(project: Project, asmId: string, req: JoinRequest, pair: JoinPair, on: boolean): JoinRequest {
  const k = pairKey(pair);
  const also = req.also ?? [];
  if (on) return also.some((p) => pairKey(p) === k) || pairKey(req) === k ? req : { ...req, also: [...also, { a: pair.a, b: pair.b }] };
  if (pairKey(req) !== k) return { ...req, also: also.filter((p) => pairKey(p) !== k) };
  // the main pair (never when editing: that joint is what's being edited)
  if (req.jointId || !also.length) return req;
  const [next, ...rest] = also;
  const ctx = contextFor(project, asmId, req.a, req.b);
  const nctx = contextFor(project, asmId, next.a, next.b);
  if (!ctx || !nctx) return req;
  return { ...req, a: next.a, b: next.b, params: carryParams(req.type, req.params, ctx, nctx), also: rest };
}

/** The settings changed from the suggestion on `from`, on top of the suggestion for `to`. */
function carryParams(type: JointType, params: JointParams, from: JointContext, to: JointContext): JointParams {
  const mem = rememberJoin(null, type, params, JOINT_SPECS[type].defaults(from));
  return recallParams(mem, type, to);
}

export interface PlannedJoint extends JoinPair {
  params: JointParams;
  /** null when this pair gets the joint, else why not */
  skip: string | null;
  fasteners: number;
}

/** Joints this request makes, one per pair (main pair first). */
export function planJoin(project: Project, asmId: string, req: JoinRequest): PlannedJoint[] {
  const spec = JOINT_SPECS[req.type];
  const main = contextFor(project, asmId, req.a, req.b);
  const count = (ctx: JointContext | null, params: JointParams) => {
    const r = ctx && spec.compute(ctx, params);
    return r && r.ok ? (r.features.fasteners?.length ?? 0) : 0;
  };
  const out: PlannedJoint[] = [{ a: req.a, b: req.b, params: req.params, skip: null, fasteners: count(main, req.params) }];
  for (const p of req.also ?? []) {
    const ctx = contextFor(project, asmId, p.a, p.b);
    if (!ctx || !main) {
      out.push({ ...p, params: {}, skip: 'A part no longer exists.', fasteners: 0 });
      continue;
    }
    if (spec.moveB) {
      out.push({ ...p, params: {}, skip: `${spec.label} joins one pair at a time.`, fasteners: 0 });
      continue;
    }
    const reason = spec.applicable(ctx);
    if (reason) {
      out.push({ ...p, params: {}, skip: reason, fasteners: 0 });
      continue;
    }
    const params = carryParams(req.type, req.params, main, ctx);
    const r = spec.compute(ctx, params);
    out.push(r.ok ? { ...p, params, skip: null, fasteners: r.features.fasteners?.length ?? 0 } : { ...p, params, skip: r.reason, fasteners: 0 });
  }
  return out;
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

/** Apply a join request to a project (create or update the joint and the ones linked to it). */
export function applyJoinRequest(project: Project, asmId: string, req: JoinRequest): Project {
  const plan = planJoin(project, asmId, req).filter((x) => !x.skip);
  if (req.jointId) {
    const members = orderedLinked(getAssembly(project, asmId), req.jointId);
    const link = plan.length > 1 ? (members.find((j) => j.link)?.link ?? newId('lnk')) : undefined;
    const byKey = new Map(members.map((j) => [pairKey(j), j]));
    let p = project;
    for (const [i, x] of plan.entries()) {
      // the edited joint keeps its id; other pairs update their joint or get a new one
      const existing = i === 0 ? members[0] : byKey.get(pairKey(x));
      byKey.delete(pairKey(x));
      if (existing) p = updateJoint(p, asmId, existing.id, { type: req.type, a: x.a, b: x.b, params: x.params, link });
      else p = addJoint(p, asmId, req.type, x.a, x.b, x.params, link).project;
    }
    // unticked (or no longer possible): those joints go
    for (const j of byKey.values()) if (j.id !== req.jointId) p = removeJoint(p, asmId, j.id);
    if (!link) p = updateJoint(p, asmId, req.jointId, { link: undefined });
    return p;
  }
  let p = project;
  const mv = creationMove(p, asmId, req);
  if (mv) {
    // seat B — together with everything already joined to it (unless that
    // group already includes A, then the parts are already fixed together)
    const group = jointGroup(p, asmId, [req.b.path[0]]);
    if (!group.includes(req.a.path[0])) p = translateInstances(p, asmId, group, mv);
  }
  const link = plan.length > 1 ? newId('lnk') : undefined;
  for (const x of plan) p = addJoint(p, asmId, req.type, x.a, x.b, x.params, link).project;
  return p;
}

export function swapRequest(project: Project, asmId: string, req: JoinRequest, keepType = true, memory: JoinMemory | null = null): JoinRequest {
  const flip = (ps: JoinPair[]) => ps.map((p) => ({ a: p.b, b: p.a }));
  const swapped = { ...req, a: req.b, b: req.a, ...(req.also ? { also: flip(req.also) } : {}), ...(req.offered ? { offered: flip(req.offered) } : {}) };
  const ctx = contextFor(project, asmId, swapped.a, swapped.b);
  if (!ctx) return swapped;
  const type: JointType = keepType && !JOINT_SPECS[req.type].applicable(ctx) ? req.type : suggestedJointType(ctx);
  return { ...swapped, type, params: recallParams(memory, type, ctx) };
}

export function instanceLabel(project: Project, asmId: string, id: string): string {
  return displayName(project, asmId, id);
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
  /** touching pairs between them with no joint yet (a box part the back isn't nailed to) */
  free: number;
}

/** How two context-level instances relate, for the selection bar and inspector. */
export function pairStatus(project: Project, asmId: string, instA: string, instB: string): PairStatus {
  const jointIds = getAssembly(project, asmId)
    .joints.filter((j) => (j.a.path[0] === instA && j.b.path[0] === instB) || (j.a.path[0] === instB && j.b.path[0] === instA))
    .map((j) => j.id);
  const free = freePairs(project, asmId, instA, instB).length;
  // partly joined (more parts of a component still touch): Join covers the rest
  if (jointIds.length) return { state: free ? 'touching' : 'joined', jointIds, free };
  const pairs = candidatePairs(project, asmId, instA, instB);
  const touching = pairs.some((p) => contextFor(project, asmId, p.a, p.b)?.contact);
  if (touching) return { state: 'touching', jointIds, free };
  if (pairs.length) return { state: 'crossing', jointIds, free };
  if (overlappingInstances(project, asmId, instA).includes(instB)) return { state: 'overlapping', jointIds, free };
  return { state: 'apart', jointIds, free };
}
