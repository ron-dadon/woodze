import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { legacyProjects, moveLegacyProjects } from './legacy';
import { buildExampleProject } from '../model/example';

/** what earlier versions wrote */
async function seedOldBrowserDb(n: number) {
  const db = new Dexie('woodler');
  db.version(1).stores({ projects: 'id, name, updatedAt', meta: 'key' });
  for (let i = 0; i < n; i++) {
    const p = { ...buildExampleProject(), id: `prj_${i}`, name: `Old ${i}`, updatedAt: new Date(2026, 0, i + 1).toISOString() };
    await db.table('projects').put({ id: p.id, name: p.name, updatedAt: p.updatedAt, data: p, thumb: 'data:image/jpeg;base64,AA' });
  }
  db.close();
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await Dexie.delete('woodler');
});

describe('moving projects from the browser into the account', () => {
  it('finds nothing (and creates nothing) when there is no old database', async () => {
    expect(await legacyProjects()).toEqual([]);
    expect(await Dexie.exists('woodler')).toBe(false);
  });

  it('uploads each project, then deletes the browser database', async () => {
    await seedOldBrowserDb(3);
    expect((await legacyProjects()).map((r) => r.name)).toEqual(['Old 2', 'Old 1', 'Old 0']);
    const fetch = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    const failed = await moveLegacyProjects();
    expect(failed).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(3);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/projects/prj_2');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body)).thumb).toBe('data:image/jpeg;base64,AA');
    expect(await Dexie.exists('woodler')).toBe(false);
  });

  it('keeps the browser copy when an upload fails', async () => {
    await seedOldBrowserDb(2);
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => (n++ === 0 ? Response.json({ error: 'nope' }, { status: 500 }) : Response.json({ ok: true }))));
    expect(await moveLegacyProjects()).toEqual(['Old 1']);
    expect((await legacyProjects()).length).toBe(2);
  });
});
