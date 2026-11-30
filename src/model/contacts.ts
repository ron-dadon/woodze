import type { Box3, Vec3 } from './types';
import { centeredBox } from './geometry';

export const CONTACT_EPS = 0.5; // mm

export interface Contact {
  /** axis (in A's local frame) of the contact normal */
  axis: 0 | 1 | 2;
  /** +1: B lies on A's +axis side, -1: on the -axis side */
  sign: 1 | -1;
  /** coordinate of the contact plane along `axis` (A frame) */
  plane: number;
  /** shared rectangle; min[axis] === max[axis] === plane */
  rect: Box3;
  area: number;
}

function overlap1(aMin: number, aMax: number, bMin: number, bMax: number): [number, number] | null {
  const lo = Math.max(aMin, bMin);
  const hi = Math.min(aMax, bMax);
  return hi - lo > CONTACT_EPS ? [lo, hi] : null;
}

/** Face contact between A (centred box of sizeA) and B (AABB in A's frame). */
export function findContact(sizeA: Vec3, bInA: Box3, eps = CONTACT_EPS): Contact | null {
  const a = centeredBox(sizeA);
  let best: Contact | null = null;
  for (const axis of [0, 1, 2] as const) {
    const others = ([0, 1, 2] as const).filter((i) => i !== axis);
    const o0 = overlap1(a.min[others[0]], a.max[others[0]], bInA.min[others[0]], bInA.max[others[0]]);
    const o1 = overlap1(a.min[others[1]], a.max[others[1]], bInA.min[others[1]], bInA.max[others[1]]);
    if (!o0 || !o1) continue;
    for (const sign of [1, -1] as const) {
      const aFace = sign > 0 ? a.max[axis] : a.min[axis];
      const bFace = sign > 0 ? bInA.min[axis] : bInA.max[axis];
      if (Math.abs(aFace - bFace) > eps) continue;
      const min: Vec3 = [0, 0, 0];
      const max: Vec3 = [0, 0, 0];
      min[axis] = max[axis] = aFace;
      min[others[0]] = o0[0];
      max[others[0]] = o0[1];
      min[others[1]] = o1[0];
      max[others[1]] = o1[1];
      const area = (o0[1] - o0[0]) * (o1[1] - o1[0]);
      if (!best || area > best.area) best = { axis, sign, plane: aFace, rect: { min, max }, area };
    }
  }
  return best;
}

/** Volume intersection of A and B (in A frame), or null. */
export function findOverlap(sizeA: Vec3, bInA: Box3, eps = CONTACT_EPS): Box3 | null {
  const a = centeredBox(sizeA);
  const min: Vec3 = [0, 0, 0];
  const max: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const o = overlap1(a.min[i], a.max[i], bInA.min[i], bInA.max[i]);
    if (!o || o[1] - o[0] <= eps) return null;
    min[i] = o[0];
    max[i] = o[1];
  }
  return { min, max };
}
