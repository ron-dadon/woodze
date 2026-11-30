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
}

export interface MetaRow {
  key: string;
  value: string;
}

class WoodlerDB extends Dexie {
  projects!: Table<ProjectRow, string>;
  meta!: Table<MetaRow, string>;
  constructor() {
    super('woodler');
    this.version(1).stores({
      projects: 'id, name, updatedAt',
      meta: 'key',
    });
  }
}

export const db = new WoodlerDB();

export async function saveProject(p: Project): Promise<void> {
  await db.transaction('rw', db.projects, db.meta, async () => {
    await db.projects.put({ id: p.id, name: p.name, updatedAt: p.updatedAt, data: p });
    await db.meta.put({ key: 'lastProjectId', value: p.id });
  });
}

export async function loadProject(id: string): Promise<Project | undefined> {
  return (await db.projects.get(id))?.data;
}

export async function listProjects(): Promise<Omit<ProjectRow, 'data'>[]> {
  const rows = await db.projects.orderBy('updatedAt').reverse().toArray();
  return rows.map(({ id, name, updatedAt }) => ({ id, name, updatedAt }));
}

export async function deleteProject(id: string): Promise<void> {
  await db.projects.delete(id);
}

export async function lastProjectId(): Promise<string | undefined> {
  return (await db.meta.get('lastProjectId'))?.value;
}
