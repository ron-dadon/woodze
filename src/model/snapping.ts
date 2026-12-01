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
  /** index of the moving box the candidate aligns (face snaps are checked with it) */
  mi: number;
}

/** Minimum real overlap (mm) for two boxes to count as sharing a face. */
const CONTACT_EPS = 0.5;

/**
 * Never let a snap jump further than this fraction of the moving piece's
 * thinnest side: zoomed out, 14 px can exceed a 2x2's whole width and the
 * piece would leap to the far side of a board.
 */
const MAX_SNAP_FRACTION = 0.4;

function near(a: Box3, b: Box3, axis: number, margin: number) {
  return a.min[axis] < b.max[axis] + margin && a.max[axis] > b.min[axis] - margin;
}

function overlapLen(a: Box3, b: Box3, axis: number, shift: number) {
  return Math.min(a.max[axis] + shift, b.max[axis]) - Math.max(a.min[axis] + shift, b.min[axis]);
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
  const thinnest = Math.min(...moving.map((m) => Math.min(m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2])));
  const t = Math.min(opts.threshold, Math.max(1, thinnest * MAX_SNAP_FRACTION));

  const perAxis: Candidate[][] = [[], [], []];
  for (const axis of [0, 1, 2] as const) {
    if (!free[axis] || !opts.enabled) continue;
    const others2 = [0, 1, 2].filter((i) => i !== axis);
    const cands: Candidate[] = [];
    moving.forEach((m, mi) => {
      for (const o of others) {
        const overlapsBoth = others2.every((j) => near(m, o, j, t));
        const overlapsOne = others2.some((j) => near(m, o, j, t));
        if (overlapsBoth) {
          cands.push({ delta: o.max[axis] - m.min[axis], kind: 'face', value: o.max[axis], target: o, mi });
          cands.push({ delta: o.min[axis] - m.max[axis], kind: 'face', value: o.min[axis], target: o, mi });
        }
        if (overlapsOne) {
          cands.push({ delta: o.min[axis] - m.min[axis], kind: 'edge', value: o.min[axis], target: o, mi });
          cands.push({ delta: o.max[axis] - m.max[axis], kind: 'edge', value: o.max[axis], target: o, mi });
          const oc = (o.min[axis] + o.max[axis]) / 2;
          const mc = (m.min[axis] + m.max[axis]) / 2;
          cands.push({ delta: oc - mc, kind: 'center', value: oc, target: o, mi });
        }
      }
    });
    if (opts.floor && axis === 1) cands.push({ delta: -all.min[1], kind: 'floor', value: 0, mi: -1 });
    const ok = cands.filter((c) => Math.abs(c.delta) <= t);
    ok.sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind] || Math.abs(a.delta) - Math.abs(b.delta));
    perAxis[axis] = ok;
  }

  // Pick the best candidate per axis, then make sure every face snap is a real
  // face contact once all axes are applied: the two boxes must still overlap on
  // both other axes. A face snap that only leaves the parts touching along an
  // edge or a corner (e.g. a rail snapped past the end of the board it should
  // butt against) is dropped, farthest first, and that axis falls back to its
  // next candidate (edge / centre alignment).
  const idx = [0, 0, 0];
  const pick = (a: number) => perAxis[a][idx[a]];
  const shiftOf = (a: number) => pick(a)?.delta ?? 0;
  for (let guard = 0; guard < 64; guard++) {
    let worst = -1;
    for (const a of [0, 1, 2]) {
      const c = pick(a);
      if (c?.kind !== 'face') continue;
      const m = moving[c.mi];
      const touching = [0, 1, 2].filter((j) => j !== a).every((j) => overlapLen(m, c.target!, j, shiftOf(j)) > CONTACT_EPS);
      if (!touching && (worst < 0 || Math.abs(c.delta) > Math.abs(pick(worst)!.delta))) worst = a;
    }
    if (worst < 0) break;
    idx[worst]++;
  }

  for (const axis of [0, 1, 2] as const) {
    if (!free[axis]) continue;
    const c = pick(axis);
    if (c) {
      delta[axis] = c.delta;
      guides.push({ axis, value: c.value, kind: c.kind, target: c.target });
    } else if (opts.grid > 0) {
      const g = opts.grid;
      delta[axis] = Math.round(all.min[axis] / g) * g - all.min[axis];
    }
  }
  return { delta, guides };
}

const PENETRATION_EPS = 0.5;

export function penetrates(a: Box3, b: Box3, shift: Vec3) {
  return [0, 1, 2].every((j) => Math.min(a.max[j] + shift[j], b.max[j]) - Math.max(a.min[j] + shift[j], b.min[j]) > PENETRATION_EPS);
}

/**
 * Parts are solid while dragging: if the moved boxes would sink into another
 * part, push them back out along a free axis so they rest face to face against
 * it. The push goes back toward the side the piece came from (where it started)
 * when there is one, otherwise the shortest way out. `start` are the moving
 * boxes before the drag. `passThrough` (indices into `others`) are parts the
 * piece is allowed to overlap - the caller passes the ones it overlapped when
 * the drag began (half laps, a freshly rotated rail) until it is pulled clear.
 */
export function pushOut(
  start: Box3[],
  others: Box3[],
  free: [boolean, boolean, boolean],
  delta: Vec3,
  passThrough: ReadonlySet<number> = new Set(),
): Vec3 {
  const d: Vec3 = [...delta];
  const solids = others.filter((_, i) => !passThrough.has(i));
  for (let pass = 0; pass < 6; pass++) {
    let best: { axis: number; push: number; preferred: boolean } | null = null;
    for (const m of start) {
      for (const o of solids) {
        if (!penetrates(m, o, d)) continue;
        for (const a of [0, 1, 2]) {
          if (!free[a]) continue;
          const up = o.max[a] - (m.min[a] + d[a]); // push toward +a
          const down = o.min[a] - (m.max[a] + d[a]); // push toward -a
          const cameFromAbove = m.min[a] >= o.max[a] - PENETRATION_EPS;
          const cameFromBelow = m.max[a] <= o.min[a] + PENETRATION_EPS;
          const opts: { push: number; preferred: boolean }[] = [
            { push: up, preferred: cameFromAbove },
            { push: down, preferred: cameFromBelow },
          ];
          for (const c of opts) {
            const better =
              !best ||
              (c.preferred && !best.preferred) ||
              (c.preferred === best.preferred && Math.abs(c.push) < Math.abs(best.push));
            if (better) best = { axis: a, ...c };
          }
        }
      }
    }
    if (!best) break;
    d[best.axis] += best.push;
  }
  return d;
}

const SUPPORT_EPS = 0.5;

/**
 * Height (context Y) the moving piece should rest at when its footprint is
 * moved by (dx, dz): on top of the highest part whose top-down footprint
 * contains the centre of the piece's footprint ("drag it over something to put
 * it on top"), otherwise on `fallback` (the floor, or where it started).
 * Parts only partly under the piece - a board dragged against another from the
 * side - don't lift it: those are handled by `pushOut` (face to face).
 * Returns the bottom height, not a delta.
 */
export function restingHeight(moving: Box3[], others: Box3[], dx: number, dz: number, fallback: number): { y: number; support: Box3 | null } {
  const all = unionBoxes(moving);
  if (!all) return { y: fallback, support: null };
  const cx = (all.min[0] + all.max[0]) / 2 + dx;
  const cz = (all.min[2] + all.max[2]) / 2 + dz;
  let best: Box3 | null = null;
  for (const o of others) {
    const inside = cx > o.min[0] + SUPPORT_EPS && cx < o.max[0] - SUPPORT_EPS && cz > o.min[2] + SUPPORT_EPS && cz < o.max[2] - SUPPORT_EPS;
    if (inside && (!best || o.max[1] > best.max[1])) best = o;
  }
  return best && best.max[1] > fallback - SUPPORT_EPS ? { y: best.max[1], support: best } : { y: fallback, support: null };
}

/** Whether a piece rests on the floor (y = 0) or on top of another part, rather than floating. */
export function isSupported(moving: Box3[], others: Box3[], floor: boolean): boolean {
  const all = unionBoxes(moving);
  if (!all) return false;
  if (floor && Math.abs(all.min[1]) < SUPPORT_EPS) return true;
  const r = restingHeight(moving, others, 0, 0, -Infinity);
  return !!r.support && Math.abs(r.y - all.min[1]) < SUPPORT_EPS;
}

/**
 * Shift-drag axis lock (docs/DESIGN.md §5): the floor axis (context X or Z)
 * the piece has moved furthest along so far — the direction the drag started.
 */
export function dominantFloorAxis(delta: Vec3): 0 | 2 {
  return Math.abs(delta[0]) >= Math.abs(delta[2]) ? 0 : 2;
}
