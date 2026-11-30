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
