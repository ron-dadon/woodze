/**
 * "Remember my last join settings" (DESIGN.md "Join memory"). After a join is
 * applied we keep its method and only the settings the user changed from the
 * suggestion for those parts (e.g. 3 rows, staggered, 50 mm screws) — not the
 * ones that were just suggested for that geometry (a count that fitted that
 * board's length). The next join starts from fresh suggestions for its own
 * parts with the remembered changes on top, when they still make a valid
 * joint there.
 */
import type { JointParams, JointType } from './types';
import { fastenerBite, JOINT_SPECS, suggestedJointType, type JointContext } from './joints';

export interface JoinMemory {
  /** method of the last applied join */
  type: JointType;
  /** per method: the settings last changed from the suggestion */
  changed: Partial<Record<JointType, JointParams>>;
}

const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);

/** Record an applied join. `suggested` = the defaults for that join's parts. */
export function rememberJoin(mem: JoinMemory | null, type: JointType, params: JointParams, suggested: JointParams): JoinMemory {
  const changed: JointParams = {};
  for (const [k, v] of Object.entries(params)) if (!same(v, suggested[k])) changed[k] = v;
  return { type, changed: { ...mem?.changed, [type]: changed } };
}

/** Suggested settings for `type` on these parts, with the remembered changes if they still work. */
export function recallParams(mem: JoinMemory | null, type: JointType, ctx: JointContext): JointParams {
  const spec = JOINT_SPECS[type];
  const base = spec.defaults(ctx);
  const changed = mem?.changed[type];
  if (!changed || !Object.keys(changed).length) return base;
  // valid here, and no worse a bite than the suggestion itself
  const baseBad = fastenerBite(ctx, base)?.level === 'bad';
  const works = (p: JointParams) => spec.compute(ctx, p).ok && (baseBad || fastenerBite(ctx, p)?.level !== 'bad');
  const merged = { ...base, ...changed };
  if (works(merged)) return merged;
  // a remembered screw / nail length that doesn't bite on these parts: use the suggested length
  const withLength = { ...merged, length: base.length };
  if ('length' in changed && base.length !== undefined && works(withLength)) return withLength;
  return base;
}

/** Method + settings for a new join: the last method when it applies here, else the suggestion. */
export function recallJoin(mem: JoinMemory | null, ctx: JointContext): { type: JointType; params: JointParams } {
  const type = mem && JOINT_SPECS[mem.type].applicable(ctx) === null ? mem.type : suggestedJointType(ctx);
  return { type, params: recallParams(mem, type, ctx) };
}
