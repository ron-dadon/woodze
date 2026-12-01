/**
 * `.woodze.json` file format (docs/DESIGN.md §9). Imports are untrusted: validate
 * shape with zod, migrate by version, then check referential integrity.
 */
import { z } from 'zod';
import { newId } from './ids';
import { gcDefinitions } from './project';
import type { Project } from './types';

export const FILE_FORMAT = 'woodze-project';
/** Files exported before the rename to Woodze (Session 17) still import. */
export const LEGACY_FILE_FORMATS = ['woodler-project'] as const;
export const FILE_VERSION = 1;
export const FILE_EXTENSION = '.woodze.json';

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

const projectSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  units: z.enum(['mm', 'in']),
  rootId: z.string().min(1),
  definitions: z.record(z.string(), z.discriminatedUnion('kind', [partDef, assemblyDef])),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const fileSchema = z.object({
  format: z.enum([FILE_FORMAT, ...LEGACY_FILE_FORMATS]),
  version: z.number().int(),
  exportedAt: z.string().optional(),
  app: z.string().optional(),
  project: z.unknown(),
});

export interface WoodzeFile {
  format: typeof FILE_FORMAT;
  version: number;
  exportedAt: string;
  app: string;
  project: Project;
}

export function serializeProject(project: Project, appVersion = '0.1.0'): string {
  const file: WoodzeFile = {
    format: FILE_FORMAT,
    version: FILE_VERSION,
    exportedAt: new Date().toISOString(),
    app: `woodze ${appVersion}`,
    project,
  };
  return JSON.stringify(file, null, 2);
}

/** Version migrations: index = from-version. v1 is the first version, nothing to do yet. */
const MIGRATIONS: Record<number, (p: unknown) => unknown> = {};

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

/** Parse + validate an imported file. Returns a project with a fresh id. Throws Error with a readable message. */
export function parseProjectFile(text: string): Project {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('File is not valid JSON.');
  }
  const head = fileSchema.safeParse(json);
  if (!head.success) throw new Error('Not a Woodze project file (missing "format": "woodze-project").');
  let version = head.data.version;
  if (version > FILE_VERSION) throw new Error(`File was made by a newer Woodze (format v${version}). Please update the app.`);
  let raw = head.data.project;
  while (version < FILE_VERSION) {
    const m = MIGRATIONS[version];
    if (!m) throw new Error(`No migration from format v${version}.`);
    raw = m(raw);
    version++;
  }
  const parsed = projectSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`Invalid project data at ${issue.path.join('.') || '(root)'}: ${issue.message}`);
  }
  const project = parsed.data as Project;
  const errors = validateIntegrity(project);
  if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
  return gcDefinitions({ ...project, id: newId('prj') });
}
