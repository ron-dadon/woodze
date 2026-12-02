/**
 * Project schema + integrity checks, shared by the app (file import) and the
 * Worker (uploads). Kept free of three.js so the Worker bundle stays small.
 */
import { z } from 'zod';
import type { Project } from './types';

const finite = z.number().finite();
const vec3 = z.tuple([finite, finite, finite]);
const quat = z.tuple([finite, finite, finite, finite]);
const positive = finite.positive().max(100000);

const instance = z.object({
  id: z.string().min(1),
  defId: z.string().min(1),
  name: z.string().optional(),
  position: vec3,
  rotation: quat,
});

const partRef = z.object({ path: z.array(z.string().min(1)).min(1) });

const joint = z.object({
  id: z.string().min(1),
  type: z.enum(['butt', 'screws', 'nails', 'pocket', 'dowels', 'dado', 'groove', 'rabbet', 'mortise', 'halflap']),
  a: partRef,
  b: partRef,
  params: z.record(z.string(), z.union([finite, z.string(), z.boolean(), z.array(finite)])),
  link: z.string().min(1).optional(),
});

const partDef = z.object({
  kind: z.literal('part'),
  id: z.string().min(1),
  name: z.string(),
  partType: z.enum(['board', 'panel']),
  length: positive,
  width: positive,
  thickness: positive,
  material: z.string(),
  preset: z.string().optional(),
});

const assemblyDef = z.object({
  kind: z.literal('assembly'),
  id: z.string().min(1),
  name: z.string(),
  children: z.array(instance),
  joints: z.array(joint),
  isComponent: z.boolean(),
});

export const projectSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  units: z.enum(['mm', 'in']),
  rootId: z.string().min(1),
  definitions: z.record(z.string(), z.discriminatedUnion('kind', [partDef, assemblyDef])),
  createdAt: z.string(),
  updatedAt: z.string(),
});


export function validateIntegrity(p: Project): string[] {
  const errors: string[] = [];
  const root = p.definitions[p.rootId];
  if (!root || root.kind !== 'assembly') errors.push('Root scene is missing.');
  for (const [key, d] of Object.entries(p.definitions)) {
    if (d.id !== key) errors.push(`Definition key ${key} does not match its id ${d.id}.`);
    if (d.kind !== 'assembly') continue;
    const ids = new Set<string>();
    for (const c of d.children) {
      if (!p.definitions[c.defId]) errors.push(`"${d.name}" references missing definition ${c.defId}.`);
      if (ids.has(c.id)) errors.push(`Duplicate instance id ${c.id} in "${d.name}".`);
      ids.add(c.id);
    }
  }
  // cycles
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    if (state.get(id) === 1) return true;
    if (state.get(id) === 2) return false;
    state.set(id, 1);
    const d = p.definitions[id];
    const cyc = d?.kind === 'assembly' && d.children.some((c) => visit(c.defId));
    state.set(id, 2);
    return cyc;
  };
  for (const id of Object.keys(p.definitions)) if (visit(id)) {
    errors.push('Components contain themselves (cycle).');
    break;
  }
  return errors;
}


/**
 * Validate untrusted project data (shape, then references / cycles). Returns
 * the project or throws an Error with a readable message.
 */
export function validateProject(raw: unknown): Project {
  const parsed = projectSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`Invalid project data at ${issue.path.join('.') || '(root)'}: ${issue.message}`);
  }
  const project = parsed.data as Project;
  const errors = validateIntegrity(project);
  if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
  return project;
}
