import { describe, expect, it } from 'vitest';
import { partGeometry } from './partGeometry';

const segs = (g: ReturnType<typeof partGeometry>) => g.edges.getAttribute('position').count / 2;

describe('part geometry', () => {
  it('a plain box has exactly 12 outline edges', () => {
    expect(segs(partGeometry([900, 38, 89], [], []))).toBe(12);
  });
  it('a through-dado adds crease edges but no diagonals', () => {
    // channel across the top face, full width
    const g = partGeometry([900, 38, 89], [{ min: [-10, 7, -44.5], max: [10, 19, 44.5] }], []);
    const pos = g.edges.getAttribute('position');
    expect(pos.count / 2).toBeGreaterThan(12);
    for (let i = 0; i < pos.count; i += 2) {
      const d = [pos.getX(i + 1) - pos.getX(i), pos.getY(i + 1) - pos.getY(i), pos.getZ(i + 1) - pos.getZ(i)];
      expect(d.filter((x) => Math.abs(x) > 1e-4)).toHaveLength(1);
    }
    // the channel bottom must be cut: mesh has more triangles than a box
    expect(g.mesh.getAttribute('position').count).toBeGreaterThan(24);
  });
});
