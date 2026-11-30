/**
 * Cut list / bill of materials. Expands every component instance from the root,
 * adds joint-generated material (tenons, dado-inserted ends) to part dimensions,
 * and counts fasteners.
 */
import { evaluateJoint, type FastenerKind } from './joints';
import { centeredBox, unionBoxes, boxSize, getAssembly } from './geometry';
import type { Box3, Project, Vec3 } from './types';

export interface CutListRow {
  key: string;
  name: string;
  material: string;
  partType: string;
  /** final stock dimensions incl. joint additions: length, width, thickness */
  length: number;
  width: number;
  thickness: number;
  qty: number;
}

export interface FastenerRow {
  kind: FastenerKind;
  diameter: number;
  length: number;
  qty: number;
}

export interface CutList {
  parts: CutListRow[];
  fasteners: FastenerRow[];
  jointCount: number;
  brokenJoints: number;
}

export function computeCutList(project: Project): CutList {
  const parts = new Map<string, CutListRow>();
  const fasteners = new Map<string, FastenerRow>();
  let jointCount = 0;
  let brokenJoints = 0;

  /** additions per part *instance path* (from root) */
  const walk = (asmId: string, prefix: string[], mult: number, adds: Map<string, Box3[]>) => {
    const asm = getAssembly(project, asmId);
    for (const j of asm.joints) {
      jointCount += mult;
      const ev = evaluateJoint(project, asmId, j);
      if (!ev.ok) {
        brokenJoints += mult;
        continue;
      }
      const ka = [...prefix, ...j.a.path].join('/');
      const kb = [...prefix, ...j.b.path].join('/');
      adds.set(ka, [...(adds.get(ka) ?? []), ...ev.features.addsA]);
      adds.set(kb, [...(adds.get(kb) ?? []), ...ev.features.addsB]);
      for (const f of ev.features.fasteners) {
        const k = `${f.kind}|${f.diameter}|${f.length}`;
        const row = fasteners.get(k) ?? { kind: f.kind, diameter: f.diameter, length: f.length, qty: 0 };
        row.qty += mult;
        fasteners.set(k, row);
      }
    }
    for (const c of asm.children) {
      const d = project.definitions[c.defId];
      if (!d) continue;
      const path = [...prefix, c.id];
      if (d.kind === 'assembly') {
        walk(d.id, path, mult, adds);
        continue;
      }
      const size: Vec3 = [d.length, d.thickness, d.width];
      const extra = adds.get(path.join('/')) ?? [];
      const bb = unionBoxes([centeredBox(size), ...extra])!;
      const [L, T, W] = boxSize(bb).map((v) => Math.round(v * 10) / 10);
      const key = `${d.name}|${d.material}|${L}|${W}|${T}`;
      const row = parts.get(key) ?? { key, name: d.name, material: d.material, partType: d.partType, length: L, width: W, thickness: T, qty: 0 };
      row.qty += mult;
      parts.set(key, row);
    }
  };
  walk(project.rootId, [], 1, new Map());
  return {
    parts: [...parts.values()].sort((a, b) => a.material.localeCompare(b.material) || b.thickness - a.thickness || b.length - a.length),
    fasteners: [...fasteners.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.length - b.length),
    jointCount,
    brokenJoints,
  };
}
