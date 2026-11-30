import { describe, expect, it } from 'vitest';
import { buildExampleProject } from './example';
import { computeCutList } from './cutlist';
import { getAssembly } from './geometry';

describe('example project', () => {
  it('builds two stools with all joints valid', () => {
    const p = buildExampleProject();
    const root = getAssembly(p, p.rootId);
    expect(root.children).toHaveLength(2);
    const stool = getAssembly(p, root.children[0].defId);
    expect(stool.isComponent).toBe(true);
    expect(stool.joints).toHaveLength(10);
    const cl = computeCutList(p);
    expect(cl.brokenJoints).toBe(0);
    expect(cl.jointCount).toBe(20);
    const legs = cl.parts.find((r) => r.name === 'Leg 2x2')!;
    expect(legs.qty).toBe(8);
    const aprons = cl.parts.filter((r) => r.name === 'Apron 1x4');
    // tenons lengthen the aprons on both ends
    expect(aprons.map((a) => a.length).sort()).toEqual([224 + 2 * 25, 324 + 2 * 25]);
    expect(cl.fasteners.reduce((n, f) => n + f.qty, 0)).toBeGreaterThan(0);
  });
});
