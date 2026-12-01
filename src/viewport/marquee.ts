/**
 * Box selection (marquee), docs/DESIGN.md §5c. Pure screen-space maths so it
 * can be unit-tested; the viewport projects each part's corners and asks
 * which parts the dragged rectangle picks.
 *
 * Like most CAD tools the drag direction picks the rule:
 * * left → right ("window"): a part is picked only if it is fully inside;
 * * right → left ("crossing"): a part is picked if the box touches it at all.
 */
import { Matrix4, Vector3, type Camera } from 'three';
import type { RenderLeaf } from './sceneData';

export type MarqueeMode = 'window' | 'crossing';

export interface ScreenRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A leaf part's projected corners (px), or null if any corner is behind the camera. */
export interface ScreenItem {
  target: string;
  pts: [number, number][] | null;
}

export function marqueeMode(startX: number, endX: number): MarqueeMode {
  return endX >= startX ? 'window' : 'crossing';
}

export function normRect(ax: number, ay: number, bx: number, by: number): ScreenRect {
  return { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
}

/**
 * Targets picked by the rectangle. A target (a context-level part or
 * component) made of several leaves needs all of them inside for a window
 * pick, and any of them touched for a crossing pick. Touching is tested on
 * the leaf's screen bounding box.
 */
export function pickInRect(items: ScreenItem[], r: ScreenRect, mode: MarqueeMode): string[] {
  const inside = (p: [number, number]) => p[0] >= r.x0 && p[0] <= r.x1 && p[1] >= r.y0 && p[1] <= r.y1;
  const byTarget = new Map<string, ScreenItem[]>();
  for (const it of items) byTarget.set(it.target, [...(byTarget.get(it.target) ?? []), it]);
  const out: string[] = [];
  for (const [target, leaves] of byTarget) {
    const hit =
      mode === 'window'
        ? leaves.every((l) => l.pts !== null && l.pts.every(inside))
        : leaves.some((l) => {
            if (!l.pts) return false;
            const xs = l.pts.map((p) => p[0]);
            const ys = l.pts.map((p) => p[1]);
            return Math.min(...xs) <= r.x1 && Math.max(...xs) >= r.x0 && Math.min(...ys) <= r.y1 && Math.max(...ys) >= r.y0;
          });
    if (hit) out.push(target);
  }
  return out;
}

/** Project the 8 corners of each selectable leaf to px relative to the canvas. */
export function projectLeaves(leaves: RenderLeaf[], camera: Camera, width: number, height: number): ScreenItem[] {
  const out: ScreenItem[] = [];
  const v = new Vector3();
  const m = new Matrix4();
  for (const leaf of leaves) {
    if (leaf.target === null) continue;
    const { length: l, thickness: t, width: w } = leaf.def;
    m.copy(leaf.world);
    let pts: [number, number][] | null = [];
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          v.set((sx * l) / 2, (sy * t) / 2, (sz * w) / 2).applyMatrix4(m).project(camera);
          if (v.z > 1 || v.z < -1) pts = null;
          if (pts) pts.push([((v.x + 1) / 2) * width, ((1 - v.y) / 2) * height]);
        }
    out.push({ target: leaf.target, pts });
  }
  return out;
}
