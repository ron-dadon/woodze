/**
 * Joint catalog and geometry. All math happens in part A's local frame where B
 * is an axis-aligned box (see docs/DESIGN.md §4, §6).
 */
import { Matrix4 } from 'three';
import type { Box3, Joint, JointParams, JointType, PartDef, PartRef, Project, Vec3 } from './types';
import { centeredBox, isAxisAligned, relativeMatrix, resolvePath, transformBox } from './geometry';
import { type Contact, findContact, findOverlap, CONTACT_EPS } from './contacts';

export type FastenerKind = 'screw' | 'nail' | 'dowel' | 'pocket';

export interface Fastener {
  kind: FastenerKind;
  /** head / entry point, A frame */
  start: Vec3;
  end: Vec3;
  diameter: number;
  length: number;
}

/** Features of an evaluated joint. Boxes are in the *owning* part's local frame; fasteners in A's frame. */
export interface JointFeatures {
  cutsA: Box3[];
  addsA: Box3[];
  cutsB: Box3[];
  addsB: Box3[];
  fasteners: Fastener[];
}

export interface JointContext {
  defA: PartDef;
  defB: PartDef;
  sizeA: Vec3;
  sizeB: Vec3;
  /** B local → A local */
  bToA: Matrix4;
  aligned: boolean;
  /** B's AABB in A frame (only meaningful if aligned) */
  bInA: Box3;
  contact: Contact | null;
  overlap: Box3 | null;
  /** matrices of A and B in the owning assembly frame */
  aMatrix: Matrix4;
  bMatrix: Matrix4;
}

export type ParamKind = 'length' | 'int' | 'bool' | 'select' | 'lengthList' | 'number';

export interface ParamField {
  key: string;
  label: string;
  kind: ParamKind;
  options?: { value: string | number; label: string }[];
  min?: number;
  max?: number;
  help?: string;
  /** bool fields: the value when the param is missing (default false) */
  defaultOn?: boolean;
  /** shown only when this returns true for the current params (default: always) */
  showIf?: (p: JointParams) => boolean;
}

/** Features expressed in A frame (B boxes not yet converted). */
interface RawFeatures {
  cutsA?: Box3[];
  addsA?: Box3[];
  cutsB?: Box3[];
  addsB?: Box3[];
  fasteners?: Fastener[];
}

type ComputeResult = { ok: true; features: RawFeatures } | { ok: false; reason: string };

export interface JointSpec {
  type: JointType;
  label: string;
  family: 'fastener' | 'housing' | 'lap';
  description: string;
  /** null when applicable, else a human reason */
  applicable(ctx: JointContext): string | null;
  defaults(ctx: JointContext): JointParams;
  fields: ParamField[];
  compute(ctx: JointContext, p: JointParams): ComputeResult;
  /** one-time translation of B (A frame) applied when the joint is created */
  moveB?(ctx: JointContext, p: JointParams): Vec3 | null;
}

// ---------------------------------------------------------------- helpers

const SCREW_LENGTHS = [16, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 120, 140];
const NAIL_LENGTHS = [25, 32, 40, 50, 65, 75, 90, 100];

function nextStandard(list: number[], v: number): number {
  return list.find((x) => x >= v) ?? list[list.length - 1];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (p: JointParams, k: string, d: number) => (typeof p[k] === 'number' ? (p[k] as number) : d);
const bool = (p: JointParams, k: string, d: boolean) => (typeof p[k] === 'boolean' ? (p[k] as boolean) : d);

/** In-plane axes of a contact, u = longer side of the footprint. */
export function planeAxes(c: Contact): { u: 0 | 1 | 2; v: 0 | 1 | 2 } {
  const others = ([0, 1, 2] as const).filter((i) => i !== c.axis);
  const e0 = c.rect.max[others[0]] - c.rect.min[others[0]];
  const e1 = c.rect.max[others[1]] - c.rect.min[others[1]];
  return e0 >= e1 ? { u: others[0], v: others[1] } : { u: others[1], v: others[0] };
}

function ext(b: Box3, i: number) {
  return b.max[i] - b.min[i];
}

/** Which B local axis is aligned with A's `axisInA`. */
function bAxisAlong(ctx: JointContext, axisInA: number): number {
  const e = ctx.bToA.elements;
  for (let j = 0; j < 3; j++) if (Math.abs(e[j * 4 + axisInA]) > 0.5) return j;
  return -1;
}

/** Fasteners closer than this many diameters risk splitting the wood. */
export const MIN_GAP_DIAMETERS = 3;

/**
 * Does the requested `inset` leave room for `count` fasteners on [lo, hi]?
 * It must fit at both ends and keep neighbours at least `minGap` apart.
 */
export function insetFits(lo: number, hi: number, count: number, inset: number, minGap = 0): boolean {
  const n = Math.max(1, Math.round(count));
  const span = hi - lo;
  if (n === 1 || inset < 0) return true;
  const gap = (span - 2 * inset) / (n - 1);
  return 2 * inset <= span && gap >= minGap - 1e-9;
}

/**
 * Evenly distributed positions along [lo, hi], `inset` from each end — the
 * user's inset is kept whenever it fits (see insetFits). When it doesn't
 * (2 nails with a 20 mm inset on a 38 mm face, or an 18 mm inset that would
 * leave them 2 mm apart) the fasteners split the span evenly instead: inset
 * = half a cell (span / 2n), e.g. 9.5 / 28.5 mm.
 */
export function spread(lo: number, hi: number, count: number, inset: number, minGap = 0): number[] {
  const n = Math.max(1, Math.round(count));
  if (n === 1) return [(lo + hi) / 2];
  const span = hi - lo;
  const ins = insetFits(lo, hi, n, inset, minGap) ? Math.max(0, inset) : span / (2 * n);
  const a = lo + ins;
  const b = hi - ins;
  return Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
}

export interface SpacingNote {
  /** warn: your inset was replaced; bad: still too close after spreading */
  level: 'warn' | 'bad';
  text: string;
}

/**
 * Plain-language notes on fastener spacing for the join panel: when the
 * typed edge inset can't be used (and what happened instead), and when the
 * fasteners end up closer than MIN_GAP_DIAMETERS × diameter even after being
 * spread evenly. One note per direction (along the face / across it, i.e.
 * rows). `fmt` formats a length in the project's units; `noun` is the plural
 * fastener name ("screws").
 */
export function spacingNotes(c: Contact, p: JointParams, fmt: (mm: number) => string, noun = 'fasteners'): SpacingNote[] {
  const manual = Array.isArray(p.positions) && (p.positions as number[]).some((x) => Number.isFinite(x));
  const { u, v } = planeAxes(c);
  const inset = Math.max(0, num(p, 'inset', 25));
  const dia = num(p, 'diameter', 4);
  const minGap = MIN_GAP_DIAMETERS * dia;
  const count = Math.max(1, Math.round(num(p, 'count', 2)));
  const rows = Math.max(1, Math.round(num(p, 'rows', 1)));
  const why = `${fmt(minGap)} (${MIN_GAP_DIAMETERS} × the ${fmt(dia)} diameter) so the wood doesn’t split`;
  const notes: SpacingNote[] = [];

  const check = (span: number, n: number, kind: 'along' | 'rows') => {
    if (n < 2 || insetFits(0, span, n, inset, minGap)) return;
    const evenGap = span / n; // spacing after spreading evenly (inset = half of it)
    const what = kind === 'rows' ? `${n} rows` : `${n} ${noun}`;
    const face = kind === 'rows' ? `this ${fmt(span)}-wide face` : `this ${fmt(span)}-long face`;
    if (evenGap < minGap - 1e-9) {
      const max = Math.max(1, Math.floor(span / minGap + 1e-9));
      const use = kind === 'rows' ? (max === 1 ? 'Use 1 row.' : `Use at most ${max} rows.`) : `Use at most ${max} ${noun}.`;
      notes.push({
        level: 'bad',
        text: `${what[0].toUpperCase()}${what.slice(1)} don’t fit on ${face}: spread as far apart as possible, they are still only ${fmt(evenGap)} apart. Keep them at least ${why}. ${use}`,
      });
      return;
    }
    const cause =
      2 * inset > span
        ? `${fmt(inset)} in from each ${kind === 'rows' ? 'edge' : 'end'} doesn’t fit on ${face}`
        : `${fmt(inset)} in from each ${kind === 'rows' ? 'edge' : 'end'}, they would be only ${fmt((span - 2 * inset) / (n - 1))} apart; they need at least ${why}`;
    const where = kind === 'rows' ? 'from each edge' : 'from each end';
    notes.push({
      level: 'warn',
      text: `${kind === 'rows' ? 'Rows' : 'Inset from ends'}: ${cause}. So the ${kind === 'rows' ? 'rows are' : `${noun} are`} spaced evenly instead: ${fmt(evenGap / 2)} ${where}, ${fmt(evenGap)} apart.`,
    });
  };

  if (!manual) check(c.rect.max[u] - c.rect.min[u], count, 'along');
  check(c.rect.max[v] - c.rect.min[v], rows, 'rows');
  return notes;
}

/** Points (A frame) on the contact plane, laid out in rows × count. */
function layout(c: Contact, p: JointParams): Vec3[] {
  const { u, v } = planeAxes(c);
  const manual = Array.isArray(p.positions) ? (p.positions as number[]).filter((x) => Number.isFinite(x)) : [];
  const inset = num(p, 'inset', 25);
  const minGap = MIN_GAP_DIAMETERS * num(p, 'diameter', 4);
  const us = manual.length
    ? manual.map((o) => c.rect.min[u] + o)
    : spread(c.rect.min[u], c.rect.max[u], num(p, 'count', 2), inset, minGap);
  const rows = Math.max(1, Math.round(num(p, 'rows', 1)));
  const vs = spread(c.rect.min[v], c.rect.max[v], rows, inset, minGap);
  // staggered: row 1 takes positions 1, 3, 5…, row 2 takes 2, 4, 6…, and so on alternately;
  // the first and last positions stay in every row unless staggerEnds is false
  const stagger = p.stagger === true && vs.length > 1;
  const keepEnd = (i: number) => p.staggerEnds !== false && (i === 0 || i === us.length - 1);
  const pts: Vec3[] = [];
  for (const [i, uu] of us.entries())
    for (const [r, vv] of vs.entries()) {
      if (stagger && !keepEnd(i) && i % 2 !== r % 2) continue;
      const pt: Vec3 = [0, 0, 0];
      pt[c.axis] = c.plane;
      pt[u] = uu;
      pt[v] = vv;
      pts.push(pt);
    }
  return pts;
}

function along(pt: Vec3, axis: number, d: number): Vec3 {
  const o = [...pt] as Vec3;
  o[axis] += d;
  return o;
}

function defaultCount(c: Contact, spacing: number): number {
  const { u } = planeAxes(c);
  const len = ext(c.rect, u);
  if (len < 60) return 1;
  return clamp(Math.round(len / spacing) + 1, 2, 8);
}

function defaultRows(c: Contact): number {
  const { v } = planeAxes(c);
  return ext(c.rect, v) >= 120 ? 2 : 1;
}

const needContact = (ctx: JointContext) =>
  !ctx.aligned
    ? 'Parts must be square to each other (90° rotations) to be joined.'
    : !ctx.contact
      ? 'Parts are not touching face-to-face. Drag one against the other first.'
      : null;

/** B's extent along the contact normal. */
const bDepth = (ctx: JointContext) => ext(ctx.bInA, ctx.contact!.axis);

function faceArea(size: Vec3, axis: number) {
  const o = [0, 1, 2].filter((i) => i !== axis);
  return size[o[0]] * size[o[1]];
}

function housingBox(c: Contact, rect: Box3, depth: number): Box3 {
  const min = [...rect.min] as Vec3;
  const max = [...rect.max] as Vec3;
  if (c.sign > 0) {
    min[c.axis] = c.plane - depth;
    max[c.axis] = c.plane;
  } else {
    min[c.axis] = c.plane;
    max[c.axis] = c.plane + depth;
  }
  return { min, max };
}

/** Classify a housing cut as dado / groove / rabbet from geometry. */
export function classifyHousing(ctx: JointContext): 'dado' | 'groove' | 'rabbet' {
  const c = ctx.contact!;
  const { u, v } = planeAxes(c);
  const a = centeredBox(ctx.sizeA);
  const touchesV = Math.abs(c.rect.min[v] - a.min[v]) < CONTACT_EPS || Math.abs(c.rect.max[v] - a.max[v]) < CONTACT_EPS;
  if (touchesV) return 'rabbet';
  return u === 0 ? 'groove' : 'dado';
}

// ---------------------------------------------------------------- fastener joints

const fastenerFields: ParamField[] = [
  { key: 'count', label: 'Count (per row)', kind: 'int', min: 1, max: 30 },
  { key: 'rows', label: 'Rows', kind: 'int', min: 1, max: 4 },
  { key: 'inset', label: 'Inset from ends', kind: 'length', min: 0 },
  { key: 'length', label: 'Length', kind: 'length', min: 5 },
  { key: 'diameter', label: 'Diameter', kind: 'length', min: 1 },
  {
    key: 'positions',
    label: 'Manual positions',
    kind: 'lengthList',
    help: 'Optional. Offsets along the joint from its start, comma separated. Overrides count.',
  },
];

/** Screws and nails can alternate between rows (dowels and pocket screws can't). */
const drivenFields: ParamField[] = [
  ...fastenerFields,
  {
    key: 'stagger',
    label: 'Stagger rows',
    kind: 'bool',
    help: 'Row 1 takes positions 1, 3, 5…, row 2 takes 2, 4, 6…, alternating.',
    showIf: (p) => num(p, 'rows', 1) >= 2,
  },
  {
    key: 'staggerEnds',
    label: 'First & last in every row',
    kind: 'bool',
    help: 'Every row gets the first and last position; the ones between alternate.',
    defaultOn: true,
    showIf: (p) => num(p, 'rows', 1) >= 2 && p.stagger === true,
  },
];

/**
 * Screws and nails are driven *through* A into B, so A must be shallow enough
 * along the contact normal for the longest stock fastener to cross it and still
 * bite into B. Joining two sheet edges, or board ends, fails this: there is
 * 400 mm of plywood between the head and the joint.
 */
const DRIVE = {
  screw: { max: SCREW_LENGTHS[SCREW_LENGTHS.length - 1], bite: 25, noun: 'screw' },
  nail: { max: NAIL_LENGTHS[NAIL_LENGTHS.length - 1], bite: 20, noun: 'nail' },
} as const;

function drivable(kind: 'screw' | 'nail') {
  return (ctx: JointContext): string | null => {
    const r = needContact(ctx);
    if (r) return r;
    const depth = ctx.sizeA[ctx.contact!.axis];
    const d = DRIVE[kind];
    if (depth > d.max - d.bite)
      return `A is ${Math.round(depth)} mm deep at this joint — no ${d.noun} can go through it. Use dowels or pocket screws.`;
    return null;
  };
}

function throughFasteners(kind: 'screw' | 'nail') {
  return (ctx: JointContext, p: JointParams): ComputeResult => {
    const r = drivable(kind)(ctx);
    if (r) return { ok: false, reason: r };
    const c = ctx.contact!;
    const len = num(p, 'length', 50);
    const dia = num(p, 'diameter', 4);
    // head sits on A's outer face; the rest goes into B
    const inA = ctx.sizeA[c.axis];
    const fasteners = layout(c, p).map((pt) => {
      const start = along(pt, c.axis, -c.sign * inA);
      return { kind, start, end: along(start, c.axis, c.sign * len), diameter: dia, length: len };
    });
    return { ok: true, features: { fasteners } };
  };
}

const butt: JointSpec = {
  type: 'butt',
  label: 'Butt + glue',
  family: 'fastener',
  description: 'Glue only. Weakest, fine for panels with long-grain glue surfaces.',
  applicable: needContact,
  defaults: () => ({}),
  fields: [],
  compute: (ctx) => {
    const r = needContact(ctx);
    return r ? { ok: false, reason: r } : { ok: true, features: {} };
  },
};

const screws: JointSpec = {
  type: 'screws',
  label: 'Screws',
  family: 'fastener',
  description: 'Wood screws driven through part A into part B.',
  applicable: drivable('screw'),
  defaults: (ctx) => {
    const c = ctx.contact!;
    const tA = ctx.sizeA[c.axis];
    return {
      count: defaultCount(c, 150),
      rows: defaultRows(c),
      inset: 25,
      length: nextStandard(SCREW_LENGTHS, tA + Math.min(bDepth(ctx) * (2 / 3), 50)),
      diameter: 4,
      positions: [],
      stagger: false,
      staggerEnds: true,
    };
  },
  fields: drivenFields,
  compute: throughFasteners('screw'),
};

const nails: JointSpec = {
  type: 'nails',
  label: 'Nails / brads',
  family: 'fastener',
  description: 'Nails through part A into part B. Quick, best combined with glue.',
  applicable: drivable('nail'),
  defaults: (ctx) => {
    const c = ctx.contact!;
    const tA = ctx.sizeA[c.axis];
    return {
      count: defaultCount(c, 100),
      rows: defaultRows(c),
      inset: 20,
      length: nextStandard(NAIL_LENGTHS, tA * 2.5),
      diameter: 2.8,
      positions: [],
      stagger: false,
      staggerEnds: true,
    };
  },
  fields: drivenFields,
  compute: throughFasteners('nail'),
};

const dowels: JointSpec = {
  type: 'dowels',
  label: 'Dowels',
  family: 'fastener',
  description: 'Hidden wooden dowels, half in each part.',
  applicable: needContact,
  defaults: (ctx) => {
    const c = ctx.contact!;
    const maxLen = 2 * Math.min(ctx.sizeA[c.axis], bDepth(ctx)) - 4;
    return {
      count: defaultCount(c, 120),
      rows: defaultRows(c),
      inset: 20,
      length: clamp(40, 10, Math.max(10, maxLen)),
      diameter: ext(c.rect, planeAxes(c).v) >= 30 ? 8 : 6,
      positions: [],
    };
  },
  fields: fastenerFields,
  compute: (ctx, p) => {
    const r = needContact(ctx);
    if (r) return { ok: false, reason: r };
    const c = ctx.contact!;
    const len = num(p, 'length', 40);
    const dia = num(p, 'diameter', 8);
    const fasteners = layout(c, { ...p, stagger: false, staggerEnds: false }).map((pt) => ({
      kind: 'dowel' as const,
      start: along(pt, c.axis, -c.sign * (len / 2)),
      end: along(pt, c.axis, c.sign * (len / 2)),
      diameter: dia,
      length: len,
    }));
    return { ok: true, features: { fasteners } };
  },
};

const pocket: JointSpec = {
  type: 'pocket',
  label: 'Pocket screws',
  family: 'fastener',
  description: 'Angled screws from pocket holes in B into A. B must meet A with its end or edge.',
  applicable: (ctx) => {
    const r = needContact(ctx);
    if (r) return r;
    const j = bAxisAlong(ctx, ctx.contact!.axis);
    return j === 1 ? "Pocket holes need B's end or edge against A (B is lying flat on A)." : null;
  },
  defaults: (ctx) => {
    const tB = ctx.defB.thickness;
    return { count: defaultCount(ctx.contact!, 150), rows: 1, inset: 25, length: tB >= 30 ? 63 : 32, diameter: 4, positions: [] };
  },
  fields: fastenerFields.filter((f) => f.key !== 'rows'),
  compute: (ctx, p) => {
    const r = pocket.applicable(ctx);
    if (r) return { ok: false, reason: r };
    const c = ctx.contact!;
    const len = num(p, 'length', 32);
    const dia = num(p, 'diameter', 4);
    // B's thickness axis expressed in A frame: tilt direction
    const e = ctx.bToA.elements;
    let t = 0;
    for (let i = 0; i < 3; i++) if (Math.abs(e[4 + i]) > 0.5) t = i;
    const tSign = Math.sign(e[4 + t]) || 1;
    const intoA = Math.min(len * 0.45, ctx.sizeA[c.axis] - 3);
    const inB = len - intoA;
    const tan = Math.tan((15 * Math.PI) / 180);
    const bCenterT = (ctx.bInA.min[t] + ctx.bInA.max[t]) / 2;
    const fasteners = layout(c, { ...p, rows: 1 }).map((pt0) => {
      const pt = [...pt0] as Vec3;
      pt[t] = bCenterT;
      const end = along(pt, c.axis, -c.sign * intoA);
      const start = along(along(pt, c.axis, c.sign * inB), t, tSign * inB * tan);
      return { kind: 'pocket' as const, start, end, diameter: dia, length: len };
    });
    return { ok: true, features: { fasteners } };
  },
};

// ---------------------------------------------------------------- housings

function housingApplicable(ctx: JointContext): string | null {
  const r = needContact(ctx);
  if (r) return r;
  const c = ctx.contact!;
  if (c.area > 0.98 * faceArea(ctx.sizeA, c.axis)) return "B covers A's whole face — nothing to house it in. Swap A/B?";
  if (ctx.sizeA[c.axis] < 6) return 'Part A is too thin to cut into.';
  return null;
}

function makeHousing(type: 'dado' | 'groove' | 'rabbet', label: string, description: string): JointSpec {
  return {
    type,
    label,
    family: 'housing',
    description,
    applicable: housingApplicable,
    defaults: (ctx) => ({ depth: Math.max(3, Math.round(ctx.sizeA[ctx.contact!.axis] / 3)) }),
    fields: [{ key: 'depth', label: 'Depth', kind: 'length', min: 1, help: 'How deep the channel goes into A. B is lengthened by the same amount.' }],
    compute: (ctx, p) => {
      const r = housingApplicable(ctx);
      if (r) return { ok: false, reason: r };
      const c = ctx.contact!;
      const depth = num(p, 'depth', 6);
      if (depth >= ctx.sizeA[c.axis] - 0.5) return { ok: false, reason: 'Depth must be less than the thickness of A.' };
      const box = housingBox(c, c.rect, depth);
      return { ok: true, features: { cutsA: [box], addsB: [box] } };
    },
  };
}

const dado = makeHousing('dado', 'Dado', 'Channel across the grain of A that B sits in. Classic shelf joint.');
const groove = makeHousing('groove', 'Groove', 'Channel along the grain of A (e.g. a panel in a frame).');
const rabbet = makeHousing('rabbet', 'Rabbet', "Step cut along A's edge that B sits in. Cabinet backs, box corners.");

// ---------------------------------------------------------------- mortise & tenon

const mortise: JointSpec = {
  type: 'mortise',
  label: 'Mortise & tenon',
  family: 'housing',
  description: "Tenon on B's end fits a mortise cut in A. Strong frame joint.",
  applicable: (ctx) => {
    const r = needContact(ctx);
    if (r) return r;
    const c = ctx.contact!;
    if (ctx.defB.partType !== 'board') return 'Tenons are cut on boards, not sheet goods. Use dowels for sheets.';
    if (bAxisAlong(ctx, c.axis) !== 0) return "B must meet A with its end (B's length pointing into A).";
    const others = [0, 1, 2].filter((i) => i !== c.axis);
    for (const i of others) if (ext(c.rect, i) < ext(ctx.bInA, i) - 1) return "B's end must sit fully on A's face.";
    if (ctx.sizeA[c.axis] < 12) return 'Part A is too thin for a mortise.';
    return null;
  },
  defaults: (ctx) => {
    const c = ctx.contact!;
    const { u, v } = planeAxes(c);
    return {
      thickness: Math.max(4, Math.round(ext(c.rect, v) / 3)),
      shoulder: Math.max(6, Math.round(ext(c.rect, u) * 0.1)),
      length: Math.round(Math.min(ctx.sizeA[c.axis] * (2 / 3), 75)),
      through: false,
    };
  },
  fields: [
    { key: 'thickness', label: 'Tenon thickness', kind: 'length', min: 2 },
    { key: 'shoulder', label: 'Shoulder (each side)', kind: 'length', min: 0 },
    { key: 'length', label: 'Tenon length', kind: 'length', min: 3 },
    { key: 'through', label: 'Through tenon', kind: 'bool' },
  ],
  compute: (ctx, p) => {
    const r = mortise.applicable(ctx);
    if (r) return { ok: false, reason: r };
    const c = ctx.contact!;
    const { u, v } = planeAxes(c);
    const through = bool(p, 'through', false);
    const depthA = ctx.sizeA[c.axis];
    const len = through ? depthA : Math.min(num(p, 'length', 30), depthA - 1);
    const th = Math.min(num(p, 'thickness', 10), ext(c.rect, v) - 2);
    const sh = Math.min(num(p, 'shoulder', 6), ext(c.rect, u) / 2 - 2);
    const rect: Box3 = { min: [...c.rect.min] as Vec3, max: [...c.rect.max] as Vec3 };
    rect.min[u] += sh;
    rect.max[u] -= sh;
    const vc = (c.rect.min[v] + c.rect.max[v]) / 2;
    rect.min[v] = vc - th / 2;
    rect.max[v] = vc + th / 2;
    const box = housingBox(c, rect, len);
    return { ok: true, features: { cutsA: [box], addsB: [box] } };
  },
};

// ---------------------------------------------------------------- half lap

function argMin(v: Vec3) {
  return v[0] <= v[1] && v[0] <= v[2] ? 0 : v[1] <= v[2] ? 1 : 2;
}

const halflap: JointSpec = {
  type: 'halflap',
  label: 'Half lap',
  family: 'lap',
  description: 'Both boards are notched so they cross flush. Boards stacked on each other are sunk into each other.',
  applicable: (ctx) => {
    if (!ctx.aligned) return 'Parts must be square to each other (90° rotations) to be joined.';
    if (ctx.defA.partType !== 'board' || ctx.defB.partType !== 'board') return 'Half laps are for boards, not sheet panels.';
    if (ctx.overlap) return null;
    if (!ctx.contact) return 'Boards must cross each other or lie stacked face-to-face.';
    if (ctx.contact.axis === 0 || bAxisAlong(ctx, ctx.contact.axis) === 0)
      return 'Half laps join boards lying across each other, not end to end.';
    return null;
  },
  defaults: (ctx) => {
    if (ctx.overlap) {
      const axis = argMin(ctx.sizeA);
      const bc = (ctx.bInA.min[axis] + ctx.bInA.max[axis]) / 2;
      return { axis, aSide: bc < 0 ? -1 : 1, ratio: 0.5 };
    }
    const c = ctx.contact!;
    return { axis: c.axis, aSide: c.sign, ratio: 0.5 };
  },
  fields: [
    { key: 'ratio', label: 'Share removed from A (0–1)', kind: 'number', min: 0.1, max: 0.9 },
    {
      key: 'aSide',
      label: 'A is notched on',
      kind: 'select',
      options: [
        { value: 1, label: '+ side' },
        { value: -1, label: '− side' },
      ],
    },
  ],
  moveB: (ctx) => {
    if (ctx.overlap || !ctx.contact) return null;
    const c = ctx.contact;
    const d = Math.min(ctx.sizeA[c.axis], bDepth(ctx));
    const m: Vec3 = [0, 0, 0];
    m[c.axis] = -c.sign * d;
    return m;
  },
  compute: (ctx, p) => {
    const r = halflap.applicable(ctx);
    if (r) return { ok: false, reason: r };
    const I = ctx.overlap;
    if (!I) return { ok: false, reason: 'Boards no longer cross each other.' };
    const axis = clamp(Math.round(num(p, 'axis', 1)), 0, 2);
    const aSide = num(p, 'aSide', 1) < 0 ? -1 : 1;
    const ratio = clamp(num(p, 'ratio', 0.5), 0.05, 0.95);
    const e = ext(I, axis);
    const mid = aSide > 0 ? I.max[axis] - e * ratio : I.min[axis] + e * ratio;
    const cutA: Box3 = { min: [...I.min] as Vec3, max: [...I.max] as Vec3 };
    const cutB: Box3 = { min: [...I.min] as Vec3, max: [...I.max] as Vec3 };
    if (aSide > 0) {
      cutA.min[axis] = mid;
      cutB.max[axis] = mid;
    } else {
      cutA.max[axis] = mid;
      cutB.min[axis] = mid;
    }
    return { ok: true, features: { cutsA: [cutA], cutsB: [cutB] } };
  },
};

// ---------------------------------------------------------------- registry

export const JOINT_SPECS: Record<JointType, JointSpec> = {
  butt,
  screws,
  nails,
  pocket,
  dowels,
  dado,
  groove,
  rabbet,
  mortise,
  halflap,
};

export const JOINT_ORDER: JointType[] = ['screws', 'nails', 'pocket', 'dowels', 'butt', 'dado', 'groove', 'rabbet', 'mortise', 'halflap'];

// ---------------------------------------------------------------- evaluation

export function makeContext(defA: PartDef, aMatrix: Matrix4, defB: PartDef, bMatrix: Matrix4): JointContext {
  const sizeA: Vec3 = [defA.length, defA.thickness, defA.width];
  const sizeB: Vec3 = [defB.length, defB.thickness, defB.width];
  const bToA = relativeMatrix(aMatrix, bMatrix);
  const aligned = isAxisAligned(bToA);
  const bInA = transformBox(centeredBox(sizeB), bToA);
  return {
    defA,
    defB,
    sizeA,
    sizeB,
    bToA,
    aligned,
    bInA,
    contact: aligned ? findContact(sizeA, bInA) : null,
    overlap: aligned ? findOverlap(sizeA, bInA) : null,
    aMatrix,
    bMatrix,
  };
}

export function contextFor(project: Project, assemblyId: string, a: PartRef, b: PartRef): JointContext | null {
  const ra = resolvePath(project, assemblyId, a.path);
  const rb = resolvePath(project, assemblyId, b.path);
  if (!ra || !rb) return null;
  return makeContext(ra.def, ra.matrix, rb.def, rb.matrix);
}

/**
 * Should A and B be swapped so that A is the receiving part? B = the part whose
 * contacting face is covered more by the footprint (its end / edge).
 */
export function shouldSwap(ctx: JointContext): boolean {
  const c = ctx.contact;
  if (!c) return false;
  const covA = c.area / faceArea(ctx.sizeA, c.axis);
  const others = [0, 1, 2].filter((i) => i !== c.axis);
  const bFace = ext(ctx.bInA, others[0]) * ext(ctx.bInA, others[1]);
  const covB = c.area / bFace;
  return covA > covB + 1e-6;
}

export type EvaluatedJoint =
  | { ok: true; joint: Joint; features: JointFeatures; ctx: JointContext }
  | { ok: false; joint: Joint; reason: string };

export function evaluateJoint(project: Project, assemblyId: string, joint: Joint): EvaluatedJoint {
  const ctx = contextFor(project, assemblyId, joint.a, joint.b);
  if (!ctx) return { ok: false, joint, reason: 'A referenced part no longer exists.' };
  const spec = JOINT_SPECS[joint.type];
  if (!spec) return { ok: false, joint, reason: `Unknown joint type ${joint.type}` };
  const res = spec.compute(ctx, joint.params);
  if (!res.ok) return { ok: false, joint, reason: res.reason };
  const aToB = ctx.bToA.clone().invert();
  const toB = (bs?: Box3[]) => (bs ?? []).map((b) => transformBox(b, aToB));
  return {
    ok: true,
    joint,
    ctx,
    features: {
      cutsA: res.features.cutsA ?? [],
      addsA: res.features.addsA ?? [],
      cutsB: toB(res.features.cutsB),
      addsB: toB(res.features.addsB),
      fasteners: res.features.fasteners ?? [],
    },
  };
}

export function applicableJoints(ctx: JointContext): { type: JointType; reason: string | null }[] {
  return JOINT_ORDER.map((type) => ({ type, reason: JOINT_SPECS[type].applicable(ctx) }));
}

export function suggestedJointType(ctx: JointContext): JointType {
  if (!ctx.contact && ctx.overlap && !halflap.applicable(ctx)) return 'halflap';
  // first applicable of: screws (simplest), dowels (edge-to-edge, ends), pocket screws, glue —
  // but not screws that would go into end grain: pocket screws or dowels hold better there
  // (end to end, both faces end grain: dowels; a board's end against a face / edge: pocket screws)
  const endToEnd = intoEndGrain(ctx) && ctx.defA.partType === 'board' && ctx.contact?.axis === GRAIN;
  const order = endToEnd
    ? (['dowels', 'pocket', 'screws', 'butt'] as const)
    : intoEndGrain(ctx)
      ? (['pocket', 'dowels', 'screws', 'butt'] as const)
      : (['screws', 'dowels', 'pocket', 'butt'] as const);
  for (const t of order) if (!JOINT_SPECS[t].applicable(ctx)) return t;
  return 'screws';
}

// ---------------------------------------------------------------- joinery advice

/** Local axis 0 is a board's length: the grain runs along it. */
const GRAIN = 0;
const THICKNESS = 1;

/** Fasteners driven through A along the contact normal would enter B's end grain. */
function intoEndGrain(ctx: JointContext): boolean {
  return !!ctx.contact && ctx.defB.partType === 'board' && bAxisAlong(ctx, ctx.contact.axis) === GRAIN;
}

/** A glued face that is end grain, on either part. */
function endGrainFace(ctx: JointContext): 'A' | 'B' | null {
  if (!ctx.contact) return null;
  if (intoEndGrain(ctx)) return 'B';
  if (ctx.defA.partType === 'board' && ctx.contact.axis === GRAIN) return 'A';
  return null;
}

/**
 * Plain-language warnings about weak joinery choices — the joint still works,
 * it's just not the strong way to do it. Shown in the Join panel and as
 * "Weak here" on the method.
 */
export function jointAdvice(ctx: JointContext, type: JointType): string[] {
  if (!ctx.contact) return [];
  const out: string[] = [];
  const bName = ctx.defB.name;
  if (type === 'screws' && intoEndGrain(ctx))
    out.push(
      `The screws go into the end grain of ${bName}, where they hold only about half as well. Fine for light loads; for a strong joint use pocket screws, dowels or a mortise & tenon.`,
    );
  if (type === 'nails' && intoEndGrain(ctx))
    out.push(`Nails in end grain pull out easily. Add glue, or use dowels or pocket screws for a joint that takes load.`);
  if ((type === 'screws' || type === 'nails') && ctx.defB.material === 'mdf' && ctx.defB.partType === 'panel' && bAxisAlong(ctx, ctx.contact.axis) !== THICKNESS)
    out.push(`Screwing into the edge of MDF tends to split it and holds poorly. Drill pilot holes and use coarse-thread screws, or use dowels.`);
  if (type === 'butt') {
    const end = endGrainFace(ctx);
    if (end)
      out.push(
        `Glue alone hardly holds on end grain (${end === 'A' ? ctx.defA.name : bName}'s end). Add dowels, screws or pocket screws — or use a mortise & tenon.`,
      );
  }
  return out;
}

/** One-line hint shown under each method in the Join panel. */
export const JOINT_HINTS: Record<JointType, string> = {
  screws: 'Through A into B',
  nails: 'Brad or finish',
  pocket: 'Hidden, angled',
  dowels: 'Hidden pins',
  butt: 'No fasteners',
  dado: 'Channel across A',
  groove: 'Channel along A',
  rabbet: "Step on A's edge",
  mortise: 'Tenon into A',
  halflap: 'Notched, flush',
};

export type BiteCheck = { level: 'ok' | 'warn' | 'bad'; text: string };

/** How far a through-fastener reaches into B, and whether that's sensible. */
export function fastenerBite(ctx: JointContext, p: JointParams): BiteCheck | null {
  const c = ctx.contact;
  if (!c) return null;
  const len = num(p, 'length', 50);
  const bite = len - ctx.sizeA[c.axis];
  const depthB = bDepth(ctx);
  const mm = (v: number) => `${Math.round(v)} mm`;
  if (bite <= 0) return { level: 'bad', text: `Too short: it doesn't reach B (A is ${mm(ctx.sizeA[c.axis])} deep).` };
  if (bite >= depthB - 1) return { level: 'bad', text: `Pokes through B (B is ${mm(depthB)} deep). Use a shorter one.` };
  if (bite < Math.min(15, depthB * 0.4)) return { level: 'warn', text: `Weak bite: only ${mm(bite)} into B.` };
  return { level: 'ok', text: `Good bite: ${mm(bite)} into B, clear of its far side.` };
}
