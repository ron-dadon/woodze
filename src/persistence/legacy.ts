/**
 * Projects saved in this browser by Woodze versions before accounts
 * (IndexedDB "woodler", docs/BACKEND.md §6). Nothing writes there any more;
 * after sign-in the Projects page offers to move them into the account, then
 * this database is deleted.
 */
import Dexie, { type Table } from 'dexie';
import type { Project } from '../model/types';
import { saveCloudProject } from './api';

const DB_NAME = 'woodler';

interface LegacyRow {
  id: string;
  name: string;
  updatedAt: string;
  data: Project;
  thumb?: string;
}

class LegacyDB extends Dexie {
  projects!: Table<LegacyRow, string>;
  constructor() {
    super(DB_NAME);
    this.version(1).stores({ projects: 'id, name, updatedAt', meta: 'key' });
  }
}

/** Projects still stored in this browser (opening never creates the database). */
export async function legacyProjects(): Promise<LegacyRow[]> {
  try {
    if (!(await Dexie.exists(DB_NAME))) return [];
    const db = new LegacyDB();
    try {
      return await db.projects.orderBy('updatedAt').reverse().toArray();
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

/**
 * Upload every browser project to the account. The browser copy is deleted
 * only if all of them made it; returns the names that failed.
 */
export async function moveLegacyProjects(onProgress?: (done: number, total: number) => void): Promise<string[]> {
  const rows = await legacyProjects();
  const failed: string[] = [];
  let done = 0;
  for (const r of rows) {
    try {
      await saveCloudProject(r.data, r.thumb);
    } catch {
      failed.push(r.name);
    }
    onProgress?.(++done, rows.length);
  }
  if (!failed.length) await Dexie.delete(DB_NAME);
  return failed;
}
