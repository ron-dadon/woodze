import { describe, expect, it } from 'vitest';
import { mateTypesFor, solveMate, suggestMateType, type MateRef } from './mate';
import type { Vec3 } from './types';

const ident = { position: [0, 0, 0] as Vec3, rotation: [0, 0, 0, 1] as [number, number, number, number] };
const face = (point: Vec3, normal: Vec3, faceCenter: Vec3 = point): MateRef => ({ kind: 'face', point, normal, faceCenter });
const pt = (point: Vec3, normal: Vec3 = [0, 1, 0]): MateRef => ({ kind: 'point', point, normal, faceCenter: point });
const close = (a: Vec3, b: Vec3) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 6));

describe('solveMate', () => {
  it('touch: slides along the normal only, faces meet', () => {
    // moving block's +x face at x=100 (tapped at y 5, z 7); fixed face at x=300 facing -x
    const r = solveMate(ident, face([100, 5, 7], [1, 0, 0]), face([300, 40, 90], [-1, 0, 0]), { type: 'touch', offset: 0, centre: false });
    close(r.position, [200, 0, 0]);
    expect(r.turned).toBe(0);
  });

  it('flush: tops line up in one plane', () => {
    const r = solveMate({ position: [0, 10, 0], rotation: [0, 0, 0, 1] }, face([0, 48, 0], [0, 1, 0]), face([500, 38, 0], [0, 1, 0]), {
      type: 'flush',
      offset: 0,
      centre: false,
    });
    close(r.position, [0, 0, 0]);
  });

  it('touch with a gap', () => {
    const r = solveMate(ident, face([100, 0, 0], [1, 0, 0]), face([300, 0, 0], [-1, 0, 0]), { type: 'touch', offset: 5, centre: false });
    // gap is measured along the fixed face's outward normal (-x): 5 mm short of it
    close(r.position, [195, 0, 0]);
  });

  it('turns the part when the faces are not parallel', () => {
    // moving face points +z; fixed face points -x; touch wants moving normal = +x
    const r = solveMate(ident, face([0, 0, 20], [0, 0, 1]), face([300, 0, 0], [-1, 0, 0]), { type: 'touch', offset: 0, centre: false });
    expect(r.turned).toBeCloseTo(90);
    // the picked point lands on the plane x = 300
    close(r.map([0, 0, 20]), [300, 0, 20]);
  });

  it('centre: also lines up the face centres', () => {
    const r = solveMate(ident, face([100, 3, 3], [1, 0, 0], [100, 0, 0]), face([300, 0, 0], [-1, 0, 0], [300, 50, 60]), {
      type: 'touch',
      offset: 0,
      centre: true,
    });
    close(r.map([100, 0, 0]), [300, 50, 60]);
  });

  it('point to point: corners meet', () => {
    const r = solveMate(ident, pt([19, 38, 19]), pt([-450, 38, 0]), { type: 'coincident', offset: 0, centre: false });
    close(r.position, [-469, 0, -19]);
  });

  it('point onto a face: only along the face normal', () => {
    const r = solveMate(ident, pt([10, 0, 10]), face([500, 38, 500], [0, 1, 0]), { type: 'coincident', offset: 0, centre: false });
    close(r.position, [0, 38, 0]);
  });

  it('offers touch / flush for faces, coincident otherwise', () => {
    expect(mateTypesFor('face', 'face')).toEqual(['touch', 'flush']);
    expect(mateTypesFor('point', 'face')).toEqual(['coincident']);
  });
});

describe('solveMate: touch really touches', () => {
  it('slides a face that would miss the target face onto it, the shortest way', () => {
    // moving: bottom face of a 38 x 89 block, at z 456..545 (beside the board); board top z -44.5..44.5
    const mq: Vec3[] = [
      [337, 0, 456],
      [375, 0, 456],
      [375, 0, 545],
      [337, 0, 545],
    ];
    const fq: Vec3[] = [
      [-450, 38, -44.5],
      [450, 38, -44.5],
      [450, 38, 44.5],
      [-450, 38, 44.5],
    ];
    const r = solveMate(
      ident,
      { kind: 'face', point: [350, 0, 500], normal: [0, -1, 0], faceCenter: [356, 0, 500.5], quad: mq },
      { kind: 'face', point: [0, 38, 0], normal: [0, 1, 0], faceCenter: [0, 38, 0], quad: fq },
      { type: 'touch', offset: 0, centre: false },
    );
    // up 38 onto the top, and in z just far enough to sit on the board (89 fits in 89)
    close(r.position, [0, 38, -500.5 + 0.0]);
  });
  it('leaves a face that already overlaps where it is', () => {
    const mq: Vec3[] = [
      [0, 0, 0],
      [38, 0, 0],
      [38, 0, 89],
      [0, 0, 89],
    ];
    const fq: Vec3[] = [
      [-450, 38, -44.5],
      [450, 38, -44.5],
      [450, 38, 44.5],
      [-450, 38, 44.5],
    ];
    const r = solveMate(
      ident,
      { kind: 'face', point: [10, 0, 10], normal: [0, -1, 0], faceCenter: [19, 0, 44.5], quad: mq },
      { kind: 'face', point: [0, 38, 0], normal: [0, 1, 0], faceCenter: [0, 38, 0], quad: fq },
      { type: 'touch', offset: 0, centre: false },
    );
    close(r.position, [0, 38, 0]);
  });
});

describe('solveMate: flush beside, and half turns', () => {
  // a 2x2 post (x -19..19, y 38..638) standing on a rail (x -400..400, y 0..38)
  const postLeft: MateRef = {
    kind: 'face',
    point: [-19, 300, 0],
    normal: [-1, 0, 0],
    faceCenter: [-19, 338, 0],
    quad: [
      [-19, 38, -19],
      [-19, 638, -19],
      [-19, 638, 19],
      [-19, 38, 19],
    ],
  };
  const railEnd: MateRef = {
    kind: 'face',
    point: [-400, 20, 5],
    normal: [-1, 0, 0],
    faceCenter: [-400, 19, 0],
    quad: [
      [-400, 0, -19],
      [-400, 38, -19],
      [-400, 38, 19],
      [-400, 0, 19],
    ],
  };
  it('puts the post flush with the rail end without sliding it down into the rail', () => {
    const post = { position: [0, 338, 0] as Vec3, rotation: [0, 0, 0, 1] as [number, number, number, number] };
    const r = solveMate(post, postLeft, railEnd, { type: 'flush', offset: 0, centre: false });
    close(r.position, [-381, 338, 0]);
    expect(r.turned).toBe(0);
  });
  it('suggests flush for faces pointing the same way, touch for facing ones', () => {
    expect(suggestMateType(postLeft, railEnd)).toBe('flush');
    expect(suggestMateType(postLeft, { ...railEnd, normal: [1, 0, 0] })).toBe('touch');
    expect(suggestMateType({ ...postLeft, kind: 'point' }, railEnd)).toBe('coincident');
  });
  it('turns a half turn about the vertical, so an upright post stays upright', () => {
    const post = { position: [0, 338, 0] as Vec3, rotation: [0, 0, 0, 1] as [number, number, number, number] };
    const r = solveMate(post, postLeft, railEnd, { type: 'touch', offset: 0, centre: false });
    expect(Math.round(r.turned)).toBe(180);
    // still upright: the part's up axis maps to world up
    const top = r.map([0, 638, 0]);
    const bottom = r.map([0, 38, 0]);
    expect(top[1] - bottom[1]).toBeCloseTo(600, 6);
  });
});
