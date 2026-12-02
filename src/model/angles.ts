import { Quaternion, Vector3 } from 'three';
import type { Quat } from './types';

/**
 * Angle snapping for the rotate handles (DESIGN.md "Rotate mode"): common
 * workshop angles — every 15° and every 22.5° (0, 15, 22.5, 30, 45, 60,
 * 67.5, 75, 90, …) — catch the drag within `within` degrees; elsewhere the
 * angle moves in whole degrees.
 */
export const SNAP_WITHIN_DEG = 4;

export function snapAngleDeg(deg: number, snapping: boolean, within = SNAP_WITHIN_DEG): number {
  if (!snapping) return Math.round(deg);
  const candidates = [Math.round(deg / 15) * 15, Math.round(deg / 22.5) * 22.5];
  let best = Math.round(deg);
  let bestD = Infinity;
  for (const c of candidates) {
    const d = Math.abs(c - deg);
    if (d <= within && d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best + 0;
}

/** "45°", "22.5°", "-90°" */
export const formatDeg = (deg: number) => `${Math.round(deg * 10) / 10}°`;

/**
 * How a piece sits, in words, for the inspector ("Lying flat · along X",
 * "Standing on end", "On its edge · turned 30°"). Euler angles read oddly
 * ("-180° 0° -90°" for an upright leg). `q` is the rotation in its assembly;
 * parts are length along local X, thickness Y, width Z.
 */
export function describeOrientation(q: Quat, kind: 'part' | 'assembly'): string {
  const rot = new Quaternion(...q);
  const up = new Vector3(0, 1, 0).applyQuaternion(rot.clone().invert()); // world up, in the piece's own axes
  const along = new Vector3(1, 0, 0).applyQuaternion(rot); // the piece's X (length), in the world
  const heading = () => {
    const flat = Math.hypot(along.x, along.z);
    if (flat < 1e-3) return '';
    if (Math.abs(along.z) / flat < 1e-3) return 'along X';
    if (Math.abs(along.x) / flat < 1e-3) return 'along Z';
    // undirected: a board pointing −X is still "along X"; give the turn from X, 0–180°
    const deg = (((Math.atan2(-along.z, along.x) * 180) / Math.PI) % 180 + 180) % 180;
    return `turned ${formatDeg(deg)}`;
  };
  const axis = [Math.abs(up.x), Math.abs(up.y), Math.abs(up.z)];
  const i = axis.indexOf(Math.max(...axis));
  if (axis[i] < 0.9995) return 'Tilted';
  if (kind === 'assembly') {
    if (up.y < 0) return 'Upside down';
    const h = heading();
    return h === 'along X' ? 'Upright' : `Upright · ${h.replace('along Z', 'turned 90°')}`;
  }
  const words = i === 0 ? 'Standing on end' : i === 1 ? 'Lying flat' : 'On its edge';
  const h = i === 0 ? '' : heading();
  return h ? `${words} · ${h}` : words;
}
