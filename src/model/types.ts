/**
 * Core data model. Everything is a Definition placed by an Instance.
 * All lengths are millimetres. See docs/DESIGN.md §3.
 */

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number]; // x, y, z, w

export type PartType = 'board' | 'panel';

export interface PartDef {
  kind: 'part';
  id: string;
  name: string;
  partType: PartType;
  /** local X */
  length: number;
  /** local Z */
  width: number;
  /** local Y */
  thickness: number;
  material: string;
  /** preset id the part was created from, informational */
  preset?: string;
}

export interface Instance {
  id: string;
  defId: string;
  name?: string;
  position: Vec3;
  rotation: Quat;
}

/** Path of instance ids from an owning assembly down to a leaf part instance. */
export interface PartRef {
  path: string[];
}

export type JointType =
  | 'butt'
  | 'screws'
  | 'nails'
  | 'pocket'
  | 'dowels'
  | 'dado'
  | 'groove'
  | 'rabbet'
  | 'mortise'
  | 'halflap';

export type JointParams = Record<string, number | string | boolean | number[]>;

export interface Joint {
  id: string;
  type: JointType;
  /** "receiving" part (gets cut / gets screwed into last) */
  a: PartRef;
  /** "inserted" part */
  b: PartRef;
  params: JointParams;
  /**
   * Joints made together in one join (a back panel nailed to every part of a
   * box it touches) share a link id: they are listed, edited and deleted as one.
   */
  link?: string;
}

export interface AssemblyDef {
  kind: 'assembly';
  id: string;
  name: string;
  children: Instance[];
  joints: Joint[];
  /** true for user components (shown in library), false for the project root scene */
  isComponent: boolean;
}

export type Definition = PartDef | AssemblyDef;

export type Units = 'mm' | 'in';

export interface Project {
  id: string;
  name: string;
  units: Units;
  rootId: string;
  definitions: Record<string, Definition>;
  createdAt: string;
  updatedAt: string;
}

/** Axis-aligned box: min / max corners. */
export interface Box3 {
  min: Vec3;
  max: Vec3;
}
