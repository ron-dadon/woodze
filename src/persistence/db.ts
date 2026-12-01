/**
 * IndexedDB persistence via Dexie (docs/DESIGN.md §8).
 */
import Dexie, { type Table } from 'dexie';
import type { Project } from '../model/types';

export interface ProjectRow {
  id: string;
  name: string;
  updatedAt: string;
  data: Project;
  /** small JPEG data URL of the viewport, for the Projects page */
  thumb?: string;
  parts?: number;
  components?: number;
}

export type ProjectSummary = Omit<ProjectRow, 'data'>;

export interface MetaRow {
  key: string;
  value: string;
}

class WoodzeDB extends Dexie {
  projects!: Table<ProjectRow, string>;
  meta!: Table<MetaRow, string>;
  constructor() {
    // the database keeps its pre-rename name: renaming it would orphan every
    // project already saved in this browser
    super('woodler');
    this.version(1).stores({
      projects: 'id, name, updatedAt',
      meta: 'key',
    });
  }
}

export const db = new WoodzeDB();

/** Leaf parts placed in the scene (component copies counted) and library components. */
export function projectStats(p: Project): { parts: number; components: number } {
  const count = (id: string, depth = 0): number => {
    const d = p.definitions[id];
    if (!d || depth > 32) return 0;
    if (d.kind === 'part') return 1;
    return d.children.reduce((n, c) => n + count(c.defId, depth + 1), 0);
  };
  const components = Object.values(p.definitions).filter((d) => d.kind === 'assembly' && d.isComponent).length;
  return { parts: count(p.rootId), components };
}

/** Save a project. `thumb` undefined keeps the stored thumbnail. */
export async function saveProject(p: Project, thumb?: string, markLastOpened = true): Promise<void> {
  await db.transaction('rw', db.projects, db.meta, async () => {
    const prev = thumb === undefined ? await db.projects.get(p.id) : undefined;
    await db.projects.put({ id: p.id, name: p.name, updatedAt: p.updatedAt, data: p, thumb: thumb ?? prev?.thumb, ...projectStats(p) });
    if (markLastOpened) await db.meta.put({ key: 'lastProjectId', value: p.id });
  });
}

export async function loadProject(id: string): Promise<Project | undefined> {
  return (await db.projects.get(id))?.data;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const rows = await db.projects.orderBy('updatedAt').reverse().toArray();
  // rows saved before stats existed: compute them from the stored project
  return rows.map(({ data, ...rest }) => (rest.parts === undefined ? { ...rest, ...projectStats(data) } : rest));
}

export async function deleteProject(id: string): Promise<void> {
  await db.projects.delete(id);
}

export async function lastProjectId(): Promise<string | undefined> {
  return (await db.meta.get('lastProjectId'))?.value;
}
