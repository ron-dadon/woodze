import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import { marqueeMode, normRect, pickInRect, projectLeaves, type ScreenItem } from './marquee';
import { buildSceneData } from './sceneData';
import { addPart, createProject } from '../model/project';

const sq = (x: number, y: number, s = 10): [number, number][] => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
];

describe('marquee', () => {
  const items: ScreenItem[] = [
    { target: 'a', pts: sq(10, 10) }, // fully inside 0..50
    { target: 'b', pts: sq(45, 10) }, // straddles the right edge
    { target: 'c', pts: sq(100, 100) }, // outside
    { target: 'd', pts: sq(20, 20) }, // component: one leaf inside…
    { target: 'd', pts: sq(200, 20) }, // …one outside
    { target: 'e', pts: null }, // behind the camera
  ];
  const r = normRect(50, 50, 0, 0);
  it('normalises the rectangle whatever the drag direction', () => {
    expect(r).toEqual({ x0: 0, y0: 0, x1: 50, y1: 50 });
  });
  it('left → right is a window pick, right → left a crossing pick', () => {
    expect(marqueeMode(10, 80)).toBe('window');
    expect(marqueeMode(80, 10)).toBe('crossing');
  });
  it('window picks only parts (and whole components) fully inside', () => {
    expect(pickInRect(items, r, 'window')).toEqual(['a']);
  });
  it('crossing picks anything the box touches', () => {
    expect(pickInRect(items, r, 'crossing')).toEqual(['a', 'b', 'd']);
  });
  it('projects real parts: a box around the scene picks both', () => {
    let p = createProject();
    p = addPart(p, p.rootId, { name: 'A', length: 400, width: 89, thickness: 38, material: 'pine' } as never, [-300, 19, 0]).project;
    p = addPart(p, p.rootId, { name: 'B', length: 400, width: 89, thickness: 38, material: 'pine' } as never, [300, 19, 0]).project;
    const cam = new PerspectiveCamera(40, 800 / 600, 5, 100000);
    cam.position.set(0, 1500, 2000);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const items = projectLeaves(buildSceneData(p, [], null).leaves, cam, 800, 600);
    expect(pickInRect(items, normRect(0, 0, 800, 600), 'window')).toHaveLength(2);
    // left half of the screen only reaches part A
    expect(pickInRect(items, normRect(0, 0, 400, 600), 'window')).toHaveLength(1);
  });
});
