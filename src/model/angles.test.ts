import { describe, expect, it } from 'vitest';
import { formatDeg, snapAngleDeg } from './angles';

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
