/**
 * Part geometry: a box plus joint additions minus joint cuts, via three-bvh-csg.
 * Cached by value so unchanged parts don't re-run CSG on every store update.
 *
 * Outline edges are computed analytically instead of with EdgesGeometry: CSG output
 * has T-junctions, which EdgesGeometry reports as boundary edges (stray diagonal
 * lines). Our solids are orthogonal polyhedra (union/difference of axis-aligned
 * boxes), so an axis-aligned triangle edge is a crease iff exactly 1 or 3 of the 4
 * quadrants around it are inside the solid.
 */
import { BoxGeometry, BufferGeometry, Float32BufferAttribute } from 'three';
import { ADDITION, Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import type { Box3, Vec3 } from '../model/types';
import { boxCenter, boxSize, centeredBox } from '../model/geometry';

const evaluator = new Evaluator();
evaluator.attributes = ['position', 'normal'];
evaluator.useGroups = false;

export interface PartGeometry {
  mesh: BufferGeometry;
  edges: BufferGeometry;
}

const cache = new Map<string, PartGeometry>();
const MAX_CACHE = 300;

const round = (n: number) => Math.round(n * 100) / 100;
const boxKey = (b: Box3) => [...b.min, ...b.max].map(round).join(',');

function brushFor(b: Box3, grow: number): Brush {
  const s = boxSize(b).map((v) => v + grow * 2) as Vec3;
  const brush = new Brush(new BoxGeometry(...s));
  brush.position.set(...boxCenter(b));
  brush.updateMatrixWorld();
  return brush;
}

const inBox = (p: number[], b: Box3) =>
  p[0] > b.min[0] && p[0] < b.max[0] && p[1] > b.min[1] && p[1] < b.max[1] && p[2] > b.min[2] && p[2] < b.max[2];

export function featureEdges(mesh: BufferGeometry, size: Vec3, cuts: Box3[], adds: Box3[]): BufferGeometry {
  const base = centeredBox(size);
  const solid = (p: number[]) => (inBox(p, base) || adds.some((a) => inBox(p, a))) && !cuts.some((c) => inBox(p, c));
  const pos = mesh.getAttribute('position');
  const index = mesh.getIndex();
  const triCount = index ? index.count / 3 : pos.count / 3;
  const vert = (i: number) => {
    const k = index ? index.getX(i) : i;
    return [pos.getX(k), pos.getY(k), pos.getZ(k)];
  };
  const seen = new Set<string>();
  const out: number[] = [];
  const eps = 0.4;
  for (let t = 0; t < triCount; t++) {
    const v = [vert(t * 3), vert(t * 3 + 1), vert(t * 3 + 2)];
    for (let e = 0; e < 3; e++) {
      const a = v[e];
      const b = v[(e + 1) % 3];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const axis = [0, 1, 2].filter((i) => Math.abs(d[i]) > 1e-4);
      if (axis.length !== 1) continue; // diagonals are never creases here
      const key = [a, b]
        .map((p) => p.map((x) => x.toFixed(2)).join(','))
        .sort()
        .join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const [o1, o2] = [0, 1, 2].filter((i) => i !== axis[0]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      let inside = 0;
      for (const s1 of [-1, 1])
        for (const s2 of [-1, 1]) {
          const p = [...m];
          p[o1] += s1 * eps;
          p[o2] += s2 * eps;
          if (solid(p)) inside++;
        }
      if (inside === 1 || inside === 3) out.push(...a, ...b);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(out, 3));
  return g;
}

export function partGeometry(size: Vec3, cuts: Box3[], adds: Box3[]): PartGeometry {
  const key = `${size.map(round).join(',')}|${adds.map(boxKey).join(';')}|${cuts.map(boxKey).join(';')}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let mesh: BufferGeometry;
  let csgCuts = cuts;
  let csgAdds = adds;
  if (!cuts.length && !adds.length) {
    mesh = new BoxGeometry(...size);
  } else {
    try {
      let result = new Brush(new BoxGeometry(...size));
      result.updateMatrixWorld();
      // grow slightly so coplanar faces don't leave slivers / z-fighting
      for (const a of adds) result = evaluator.evaluate(result, brushFor(a, 0.02), ADDITION);
      for (const c of cuts) result = evaluator.evaluate(result, brushFor(c, 0.05), SUBTRACTION);
      mesh = result.geometry;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
    } catch (e) {
      console.warn('CSG failed, falling back to plain box', e);
      mesh = new BoxGeometry(...size);
      csgCuts = [];
      csgAdds = [];
    }
  }
  const geom = { mesh, edges: featureEdges(mesh, size, csgCuts, csgAdds) };
  if (cache.size > MAX_CACHE) {
    const first = cache.keys().next().value;
    // not disposed: a mounted mesh may still use it; GC reclaims it once unmounted
    if (first !== undefined) cache.delete(first);
  }
  cache.set(key, geom);
  return geom;
}
