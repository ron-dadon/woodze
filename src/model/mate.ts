/**
 * Mates (docs/DESIGN.md §5b): put a face or point of one part onto a face or
 * point of another, like SolidWorks' coincident / flush mates. Pure maths on
 * instance transforms in the edit-context frame, so it is unit-testable.
 */
import { Quaternion, Vector3 } from 'three';
import type { Quat, Vec3 } from './types';

export type MateKind = 'face' | 'point';
export type MateType = 'touch' | 'flush' | 'coincident';

/** A picked reference, in context coordinates. */
export interface MateRef {
  kind: MateKind;
  /** the picked point (for a face: where it was tapped) */
  point: Vec3;
  /** outward normal of the picked face (for a point: of the face it sits on) */
  normal: Vec3;
  /** centre of the picked face */
  faceCenter: Vec3;
  /** corners of the picked face (in order), when known */
  quad?: Vec3[];
}

export interface MateOptions {
  type: MateType;
  /** gap between the two references, along the fixed face's normal (mm) */
  offset: number;
  /** also slide the moving face so the two face centres line up */
  centre: boolean;
}

export interface Transform {
  position: Vec3;
  rotation: Quat;
}

export interface MateResult extends Transform {
  /** maps a context point attached to the moving part to where it ends up */
  map: (p: Vec3) => Vec3;
  /** degrees the moving part was turned to make the faces parallel */
  turned: number;
}

const v = (a: Vec3) => new Vector3(a[0], a[1], a[2]);
const arr = (a: Vector3): Vec3 => [a.x, a.y, a.z];

/** Which mate types make sense for two references. */
export function mateTypesFor(a: MateKind, b: MateKind): MateType[] {
  return a === 'face' && b === 'face' ? ['touch', 'flush'] : ['coincident'];
}

/**
 * The mate type that needs the least turning for two picked faces: faces that
 * already point the same way want Flush (lining up the outsides of two
 * boards), faces that point at each other want Touch. Anything with a point
 * is a Meet.
 */
export function suggestMateType(a: MateRef, b: MateRef): MateType {
  if (a.kind !== 'face' || b.kind !== 'face') return 'coincident';
  return v(a.normal).normalize().dot(v(b.normal).normalize()) > 0 ? 'flush' : 'touch';
}

/**
 * Shortest rotation taking unit vector `from` to `to`. For opposite vectors
 * any half turn works; turn about the vertical when possible so a part that
 * stands upright stays upright (setFromUnitVectors picks an arbitrary axis).
 */
function turnBetween(from: Vector3, to: Vector3): Quaternion {
  const q = new Quaternion();
  if (from.dot(to) > -1 + 1e-6) return q.setFromUnitVectors(from, to);
  for (const pref of [new Vector3(0, 1, 0), new Vector3(1, 0, 0), new Vector3(0, 0, 1)]) {
    const axis = pref.sub(from.clone().multiplyScalar(pref.dot(from)));
    if (axis.lengthSq() > 1e-6) return q.setFromAxisAngle(axis.normalize(), Math.PI);
  }
  return q;
}

/**
 * Where the moving part goes so that `refM` (on it) meets `refF` (on the
 * fixed part).
 *
 * * Faces, touch: the faces end up facing each other in one plane (normals
 *   opposite) — e.g. a rail's end against a leg.
 * * Faces, flush: the faces end up in one plane facing the same way — e.g.
 *   lining up the tops of two boards.
 *   For both, the moving part is first turned (about the picked point) if the
 *   faces aren't parallel, then slid along the normal. Sideways it stays put —
 *   unless `centre` is on, or (touch only) the faces would not overlap at
 *   all: then it slides the shortest way until they do, so "touch" really
 *   touches. Flush faces are often side by side (a leg's outside flush with
 *   a rail's end), so flush never slides sideways.
 * * Point to point: the moving point lands on the fixed point.
 * * Point and face: the point lands in the face's plane (slides along the
 *   face's normal only).
 */
export function solveMate(moving: Transform, refM: MateRef, refF: MateRef, opts: MateOptions): MateResult {
  const pivot = v(refM.point);
  const q = new Quaternion();
  let turned = 0;
  const bothFaces = refM.kind === 'face' && refF.kind === 'face';
  if (bothFaces) {
    const nM = v(refM.normal).normalize();
    const want = v(refF.normal).normalize();
    if (opts.type === 'touch') want.negate();
    if (nM.dot(want) < 1 - 1e-6) {
      q.copy(turnBetween(nM, want));
      turned = (nM.angleTo(want) * 180) / Math.PI;
    }
  }
  const rotateAboutPivot = (p: Vec3) => arr(v(p).sub(pivot).applyQuaternion(q).add(pivot));

  // translation after the turn
  const pM = v(refM.point); // the pivot does not move when turning
  const pF = v(refF.point);
  const nF = v(refF.normal).normalize();
  const shift = new Vector3();
  if (bothFaces) {
    shift.copy(nF).multiplyScalar(pF.clone().sub(pM).dot(nF) + opts.offset);
    if (opts.centre) {
      const cM = v(rotateAboutPivot(refM.faceCenter)).add(shift);
      const inPlane = v(refF.faceCenter).sub(cM);
      inPlane.sub(nF.clone().multiplyScalar(inPlane.dot(nF)));
      shift.add(inPlane);
    } else if (opts.type === 'touch' && refM.quad && refF.quad && refF.quad.length === 4) {
      // make sure the faces overlap: per in-plane direction of the fixed face,
      // slide the moving face's extent the shortest way into contact
      const f0 = v(refF.quad[0]);
      for (const corner of [refF.quad[1], refF.quad[3]]) {
        const axis = v(corner).sub(f0);
        const len = axis.length();
        if (len < 1e-9) continue;
        axis.divideScalar(len);
        const ms = refM.quad.map((p) => v(rotateAboutPivot(p)).add(shift).sub(f0).dot(axis));
        const a0 = Math.min(...ms);
        const a1 = Math.max(...ms);
        const overlap = Math.min(a1, len) - Math.max(a0, 0);
        if (overlap > 1e-6) continue;
        // bring the smaller extent inside the bigger one, moving as little as possible
        const s = a1 - a0 <= len ? Math.min(Math.max(0, -a0), len - a1) : Math.min(Math.max(0, len - a1), -a0);
        shift.addScaledVector(axis, s);
      }
    }
  } else if (refM.kind === 'point' && refF.kind === 'point') {
    shift.copy(pF).sub(pM).add(nF.clone().multiplyScalar(opts.offset));
  } else if (refF.kind === 'face') {
    // moving point onto the fixed face's plane
    shift.copy(nF).multiplyScalar(pF.clone().sub(pM).dot(nF) + opts.offset);
  } else {
    // moving face's plane through the fixed point
    const nM = v(refM.normal).normalize();
    shift.copy(nM).multiplyScalar(pF.clone().sub(pM).dot(nM) + opts.offset);
  }

  const map = (p: Vec3) => arr(v(rotateAboutPivot(p)).add(shift));
  const rot = q.clone().multiply(new Quaternion(...moving.rotation));
  return { position: map(moving.position), rotation: [rot.x, rot.y, rot.z, rot.w], map, turned };
}
