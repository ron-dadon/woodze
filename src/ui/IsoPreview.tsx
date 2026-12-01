/** Isometric SVG of a box (part preview / library thumbnail), in the 3-tone wood look. */
import { MATERIALS } from '../model/presets';

const C = Math.cos(Math.PI / 6);
const S = Math.sin(Math.PI / 6);

/** size = [x (length), y (up), z (width)] in any unit. */
export function IsoBox({
  size,
  material = 'pine',
  width = 120,
  height = 120,
  outline = '#C2410C',
  label,
}: {
  size: [number, number, number];
  material?: string;
  width?: number;
  height?: number;
  outline?: string;
  label: string;
}) {
  const look = MATERIALS[material] ?? MATERIALS.pine;
  const [x, y, z] = size.map((v) => Math.max(v, 1e-6));
  // projection: X → (C, S), Z → (−C, S), Y → (0, −1)
  const P = (px: number, py: number, pz: number): [number, number] => [px * C - pz * C, px * S + pz * S - py];
  const pts = {
    top: [P(0, y, 0), P(x, y, 0), P(x, y, z), P(0, y, z)],
    right: [P(x, y, 0), P(x, y, z), P(x, 0, z), P(x, 0, 0)],
    left: [P(0, y, z), P(x, y, z), P(x, 0, z), P(0, 0, z)],
  };
  const all = [...pts.top, ...pts.right, ...pts.left];
  const minX = Math.min(...all.map((p) => p[0]));
  const maxX = Math.max(...all.map((p) => p[0]));
  const minY = Math.min(...all.map((p) => p[1]));
  const maxY = Math.max(...all.map((p) => p[1]));
  const pad = Math.max(maxX - minX, maxY - minY) * 0.06;
  const vb = `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`;
  const sw = Math.max(maxX - minX, maxY - minY) / 80;
  const poly = (p: [number, number][]) => p.map((q) => q.join(',')).join(' ');
  return (
    <svg width={width} height={height} viewBox={vb} role="img" aria-label={label} preserveAspectRatio="xMidYMid meet">
      <polygon points={poly(pts.right)} fill={look.side} stroke={outline} strokeWidth={sw} strokeLinejoin="round" />
      <polygon points={poly(pts.left)} fill={look.front} stroke={outline} strokeWidth={sw} strokeLinejoin="round" />
      <polygon points={poly(pts.top)} fill={look.top} stroke={outline} strokeWidth={sw} strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Isometric SVG of several boxes (a component's parts, in its own frame): the
 * library thumbnail. Same view as IsoBox (from +X +Y +Z). Boxes are painted
 * far to near (by the sum of their centre coordinates), which is exact for
 * boxes that don't interpenetrate along the view.
 */
export function IsoBoxes({
  boxes,
  width = 120,
  height = 120,
  outline = '#6E5434',
  label,
}: {
  boxes: { min: [number, number, number]; max: [number, number, number]; material?: string }[];
  width?: number;
  height?: number;
  outline?: string;
  label: string;
}) {
  const P = (px: number, py: number, pz: number): [number, number] => [px * C - pz * C, px * S + pz * S - py];
  const faces = [...boxes]
    .sort((a, b) => a.min[0] + a.max[0] + a.min[1] + a.max[1] + a.min[2] + a.max[2] - (b.min[0] + b.max[0] + b.min[1] + b.max[1] + b.min[2] + b.max[2]))
    .map((b) => {
      const [x0, y0, z0] = b.min;
      const [x1, y1, z1] = b.max;
      const look = MATERIALS[b.material ?? 'pine'] ?? MATERIALS.pine;
      return [
        { pts: [P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1), P(x1, y0, z0)], fill: look.side },
        { pts: [P(x0, y1, z1), P(x1, y1, z1), P(x1, y0, z1), P(x0, y0, z1)], fill: look.front },
        { pts: [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], fill: look.top },
      ];
    });
  const all = faces.flat().flatMap((f) => f.pts);
  if (!all.length) return null;
  const minX = Math.min(...all.map((p) => p[0]));
  const maxX = Math.max(...all.map((p) => p[0]));
  const minY = Math.min(...all.map((p) => p[1]));
  const maxY = Math.max(...all.map((p) => p[1]));
  const span = Math.max(maxX - minX, maxY - minY, 1e-6);
  const pad = span * 0.06;
  const vb = `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`;
  const sw = span / 110;
  const poly = (p: [number, number][]) => p.map((q) => q.join(',')).join(' ');
  return (
    <svg width={width} height={height} viewBox={vb} role="img" aria-label={label} preserveAspectRatio="xMidYMid meet">
      {faces.flat().map((f, i) => (
        <polygon key={i} points={poly(f.pts)} fill={f.fill} stroke={outline} strokeWidth={sw} strokeLinejoin="round" />
      ))}
    </svg>
  );
}
