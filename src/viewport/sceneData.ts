/**
 * Turns the project into flat render data: leaf parts with world matrices,
 * joint cuts / additions per part, fasteners. Pure — no React.
 */
import { Matrix4 } from 'three';
import type { Box3, Joint, PartDef, Project } from '../model/types';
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
}

export interface JointStatus {
  joint: Joint;
  assemblyId: string;
  ok: boolean;
  reason?: string;
}

export interface SceneData {
  leaves: RenderLeaf[];
  fasteners: RenderFastener[];
  joints: JointStatus[];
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
    if (isContextJoint) joints.push({ joint, assemblyId: asmId, ok: ev.ok, reason: ev.ok ? undefined : ev.reason });
    if (!ev.ok) continue;
    const la = byKey.get(keyOf([...prefix, ...joint.a.path]));
    const lb = byKey.get(keyOf([...prefix, ...joint.b.path]));
    if (la) {
      la.cuts.push(...ev.features.cutsA);
      la.adds.push(...ev.features.addsA);
      ev.features.fasteners.forEach((f, i) =>
        fasteners.push({ key: `${keyOf(prefix)}:${joint.id}:${i}`, fastener: f, world: la.world }),
      );
    }
    if (lb) {
      lb.cuts.push(...ev.features.cutsB);
      lb.adds.push(...ev.features.addsB);
    }
  }
  return { leaves, fasteners, joints };
}
