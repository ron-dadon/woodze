import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { describeOrientation, formatDeg, snapAngleDeg } from './angles';
import { buildExampleProject } from './example';
import { getAssembly } from './geometry';

describe('rotate angle snapping', () => {
  it('catches common angles within 4°', () => {
    expect(snapAngleDeg(43.2, true)).toBe(45);
    expect(snapAngleDeg(21, true)).toBe(22.5);
    expect(snapAngleDeg(-88, true)).toBe(-90);
    expect(snapAngleDeg(14, true)).toBe(15);
    expect(snapAngleDeg(66, true)).toBe(67.5);
    expect(snapAngleDeg(1.5, true)).toBe(0);
  });
  it('moves in whole degrees elsewhere, or with snapping off', () => {
    expect(snapAngleDeg(37.4, true)).toBe(37);
    expect(snapAngleDeg(43.2, false)).toBe(43);
  });
  it('formats', () => {
    expect(formatDeg(22.5)).toBe('22.5°');
    expect(formatDeg(-90)).toBe('-90°');
  });
});

describe('describeOrientation', () => {
  const q = (axis: [number, number, number], deg: number): [number, number, number, number] => {
    const r = new Quaternion().setFromAxisAngle(new Vector3(...axis), (deg * Math.PI) / 180);
    return [r.x, r.y, r.z, r.w];
  };
  it('names how a part sits', () => {
    expect(describeOrientation([0, 0, 0, 1], 'part')).toBe('Lying flat · along X');
    expect(describeOrientation(q([0, 1, 0], 90), 'part')).toBe('Lying flat · along Z');
    expect(describeOrientation(q([0, 1, 0], 30), 'part')).toBe('Lying flat · turned 30°');
    expect(describeOrientation(q([1, 0, 0], 90), 'part')).toBe('On its edge · along X');
    expect(describeOrientation(q([0, 0, 1], 90), 'part')).toBe('Standing on end');
    expect(describeOrientation(q([0, 0, 1], 20), 'part')).toBe('Tilted');
  });
  it('the example legs stand on end', () => {
    const p = buildExampleProject();
    const stool = getAssembly(p, getAssembly(p, p.rootId).children[0].defId);
    const leg = stool.children.find((c) => p.definitions[c.defId]?.name === 'Leg 2x2')!;
    expect(describeOrientation(leg.rotation, 'part')).toBe('Standing on end');
  });
  it('components: upright and turned', () => {
    expect(describeOrientation([0, 0, 0, 1], 'assembly')).toBe('Upright');
    expect(describeOrientation(q([0, 1, 0], 45), 'assembly')).toBe('Upright · turned 45°');
    expect(describeOrientation(q([1, 0, 0], 180), 'assembly')).toBe('Upside down');
  });
});
