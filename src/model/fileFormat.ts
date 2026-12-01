/**
 * `.woodze.json` file format (docs/DESIGN.md §9). Imports are untrusted: validate
 * shape with zod, migrate by version, then check referential integrity.
 */
import { z } from 'zod';
import { newId } from './ids';
import { gcDefinitions } from './project';
import type { Project } from './types';
import { validateProject } from './projectSchema';

export { validateIntegrity } from './projectSchema';

export const FILE_FORMAT = 'woodze-project';
/** Files exported before the rename to Woodze (Session 17) still import. */
export const LEGACY_FILE_FORMATS = ['woodler-project'] as const;
export const FILE_VERSION = 1;
export const FILE_EXTENSION = '.woodze.json';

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
  const project = validateProject(raw);
  return gcDefinitions({ ...project, id: newId('prj') });
}
