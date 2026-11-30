import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { deleteProject, lastProjectId, listProjects, loadProject, saveProject } from './db';
import { buildExampleProject } from '../model/example';
import { createProject } from '../model/project';

describe('IndexedDB persistence', () => {
  it('saves, lists, loads and deletes projects', async () => {
    const a = buildExampleProject();
    const b = { ...createProject('Second'), updatedAt: new Date(Date.now() + 1000).toISOString() };
    await saveProject(a);
    await saveProject(b);
    expect(await lastProjectId()).toBe(b.id);
    const list = await listProjects();
    expect(list.map((r) => r.name)).toEqual(['Second', a.name]);
    const loaded = await loadProject(a.id);
    expect(loaded).toEqual(a);
    await deleteProject(a.id);
    expect((await listProjects()).length).toBe(1);
  });
});
