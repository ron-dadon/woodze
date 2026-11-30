/**
 * Built-in example: a small stool (legs, aprons joined with mortise & tenon,
 * a plywood top screwed on) turned into a reusable component, placed twice.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';
import { cleanQuat, getAssembly } from './geometry';
import { addJoint, addPart, createProject, duplicateInstances, makeComponent, type NewPartSpec } from './project';
import { contextFor, JOINT_SPECS } from './joints';
import type { JointType, Project, Quat, Vec3 } from './types';

/** Quaternion that maps local X → xTo and local Y → yTo. */
export function quatFromAxes(xTo: Vec3, yTo: Vec3): Quat {
  const x = new Vector3(...xTo);
  const y = new Vector3(...yTo);
  const z = new Vector3().crossVectors(x, y);
  const q = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
  return cleanQuat([q.x, q.y, q.z, q.w]);
}

const LEG: NewPartSpec = { name: 'Leg 2x2', partType: 'board', length: 450, width: 38, thickness: 38, material: 'pine', preset: '2x2' };
const apron = (length: number): NewPartSpec => ({ name: 'Apron 1x4', partType: 'board', length, width: 89, thickness: 19, material: 'pine', preset: '1x4' });
const TOP: NewPartSpec = { name: 'Top', partType: 'panel', length: 400, width: 300, thickness: 18, material: 'plywood', preset: 'ply18' };

export function buildExampleProject(): Project {
  let p = createProject('Example — two stools');
  const root = p.rootId;
  const put = (spec: NewPartSpec, pos: Vec3, rot: Quat) => {
    const r = addPart(p, root, spec, pos, rot);
    p = r.project;
    return r.instanceId;
  };
  const up = quatFromAxes([0, 1, 0], [1, 0, 0]); // length vertical
  const alongX = quatFromAxes([1, 0, 0], [0, 0, 1]); // thickness along Z, width vertical
  const alongZ = quatFromAxes([0, 0, 1], [1, 0, 0]); // thickness along X, width vertical

  const legs: string[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) legs.push(put(LEG, [sx * 181, 225, sz * 131], up));
  const y = 450 - 44.5;
  const front = put(apron(324), [0, y, 140.5], alongX);
  const back = put(apron(324), [0, y, -140.5], alongX);
  const left = put(apron(224), [-190.5, y, 0], alongZ);
  const right = put(apron(224), [190.5, y, 0], alongZ);
  const top = put(TOP, [0, 459, 0], [0, 0, 0, 1]);

  const join = (type: JointType, a: string, b: string) => {
    const ctx = contextFor(p, root, { path: [a] }, { path: [b] });
    if (!ctx || JOINT_SPECS[type].applicable(ctx)) return;
    p = addJoint(p, root, type, { path: [a] }, { path: [b] }, JOINT_SPECS[type].defaults(ctx)).project;
  };
  const [lb, lf, rb, rf] = legs; // (-x,-z) (-x,+z) (+x,-z) (+x,+z)
  join('mortise', lf, front);
  join('mortise', rf, front);
  join('mortise', lb, back);
  join('mortise', rb, back);
  join('mortise', lb, left);
  join('mortise', lf, left);
  join('mortise', rb, right);
  join('mortise', rf, right);
  join('screws', top, front);
  join('screws', top, back);

  const all = getAssembly(p, root).children.map((c) => c.id);
  void top;
  const mc = makeComponent(p, root, all, 'Stool');
  p = duplicateInstances(mc.project, root, [mc.instanceId], [600, 0, 0]).project;
  return p;
}
