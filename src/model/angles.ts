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
