/**
 * Drag snapping (docs/DESIGN.md §5). Works on world-space AABBs, independently
 * per free axis. Priority: face contact > floor > flush edge > centre > grid.
 */
import type { Box3, Vec3 } from './types';
import { unionBoxes } from './geometry';

export type SnapKind = 'face' | 'floor' | 'edge' | 'center' | 'grid';

export interface SnapGuide {
  axis: 0 | 1 | 2;
  /** world coordinate of the snapped plane along `axis` */
  value: number;
  kind: SnapKind;
  /** the other box involved (for drawing) */
  target?: Box3;
}

export interface SnapOptions {
  threshold: number;
  floor: boolean;
  grid: number; // 0 = off
  enabled: boolean;
}

const PRIORITY: Record<SnapKind, number> = { face: 0, floor: 1, edge: 2, center: 3, grid: 4 };

interface Candidate {
  delta: number;
  kind: SnapKind;
  value: number;
  target?: Box3;
}

function near(a: Box3, b: Box3, axis: number, margin: number) {
  return a.min[axis] < b.max[axis] + margin && a.max[axis] > b.min[axis] - margin;
}

export function snapDelta(
  moving: Box3[],
  others: Box3[],
  free: [boolean, boolean, boolean],
  opts: SnapOptions,
): { delta: Vec3; guides: SnapGuide[] } {
  const delta: Vec3 = [0, 0, 0];
  const guides: SnapGuide[] = [];
  const all = unionBoxes(moving);
  if (!all) return { delta, guides };
  const t = opts.threshold;

  const perAxis: (Candidate[] | null)[] = [null, null, null];
  for (const axis of [0, 1, 2] as const) {
    if (!free[axis]) continue;
    const others2 = [0, 1, 2].filter((i) => i !== axis);
    const cands: Candidate[] = [];
    if (opts.enabled) {
      for (const m of moving) {
        for (const o of others) {
          const overlapsBoth = others2.every((j) => near(m, o, j, t));
          const overlapsOne = others2.some((j) => near(m, o, j, t));
          if (overlapsBoth) {
            cands.push({ delta: o.max[axis] - m.min[axis], kind: 'face', value: o.max[axis], target: o });
            cands.push({ delta: o.min[axis] - m.max[axis], kind: 'face', value: o.min[axis], target: o });
          }
          if (overlapsOne) {
            cands.push({ delta: o.min[axis] - m.min[axis], kind: 'edge', value: o.min[axis], target: o });
            cands.push({ delta: o.max[axis] - m.max[axis], kind: 'edge', value: o.max[axis], target: o });
            const oc = (o.min[axis] + o.max[axis]) / 2;
            const mc = (m.min[axis] + m.max[axis]) / 2;
            cands.push({ delta: oc - mc, kind: 'center', value: oc, target: o });
          }
        }
      }
      if (opts.floor && axis === 1) cands.push({ delta: -all.min[1], kind: 'floor', value: 0 });
    }
    const ok = cands.filter((c) => Math.abs(c.delta) <= t);
    ok.sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind] || Math.abs(a.delta) - Math.abs(b.delta));
    perAxis[axis] = ok;
  }

  // Two face snaps against the same box on different axes would leave the parts
  // touching corner-to-corner (only along an edge). Keep the closer one; the
  // other axis falls back to edge / centre alignment.
  const best = perAxis.map((c) => c?.[0]);
  for (const a of [0, 1, 2]) {
    for (const b of [0, 1, 2]) {
      if (a >= b) continue;
      const ca = best[a];
      const cb = best[b];
      if (ca?.kind === 'face' && cb?.kind === 'face' && ca.target === cb.target) {
        const drop = Math.abs(ca.delta) <= Math.abs(cb.delta) ? b : a;
        best[drop] = perAxis[drop]!.find((c) => !(c.kind === 'face' && c.target === ca.target));
      }
    }
  }

  for (const axis of [0, 1, 2] as const) {
    if (!free[axis]) continue;
    const pick = best[axis];
    if (pick) {
      delta[axis] = pick.delta;
      guides.push({ axis, value: pick.value, kind: pick.kind, target: pick.target });
    } else if (opts.grid > 0) {
      const g = opts.grid;
      delta[axis] = Math.round(all.min[axis] / g) * g - all.min[axis];
    }
  }
  return { delta, guides };
}
