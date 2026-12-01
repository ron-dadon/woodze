/**
 * Cloud projects of the signed-in user (docs/BACKEND.md §3). Every query is
 * scoped by user_id; someone else's project answers 404.
 */
import { validateProject } from '../src/model/projectSchema';
import type { Project } from '../src/model/types';
import { error, json, sameOrigin } from './http';
import type { User } from './auth';

export const MAX_PROJECT_BYTES = 1_500_000;
export const MAX_THUMB_BYTES = 200_000;

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  thumb: string | null;
  parts: number;
  components: number;
}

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

export async function handleProjects(req: Request, env: Env, url: URL, user: User): Promise<Response> {
  const m = url.pathname.match(/^\/api\/projects(?:\/([^/]+))?$/);
  if (!m) return error(404, 'Not found');
  const id = m[1] ? decodeURIComponent(m[1]) : null;
  if (req.method !== 'GET' && !sameOrigin(req, url)) return error(403, 'Cross-site request refused.');

  if (!id && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT id, name, updated_at AS updatedAt, thumb, parts, components
         FROM projects WHERE user_id = ? ORDER BY updated_at DESC`,
    )
      .bind(user.id)
      .all<ProjectSummary>();
    return json({ projects: results });
  }
  if (!id) return error(405, 'Method not allowed');

  if (req.method === 'GET') {
    const row = await env.DB.prepare('SELECT data FROM projects WHERE user_id = ? AND id = ?').bind(user.id, id).first<{ data: string }>();
    if (!row) return error(404, 'Project not found.');
    return json({ project: JSON.parse(row.data) });
  }

  if (req.method === 'PUT') {
    const text = await req.text();
    if (text.length > MAX_PROJECT_BYTES + MAX_THUMB_BYTES + 1000) return error(413, 'Project is too large to save.');
    let body: { project?: unknown; thumb?: unknown };
    try {
      body = JSON.parse(text);
    } catch {
      return error(400, 'Body is not valid JSON.');
    }
    let project: Project;
    try {
      project = validateProject(body.project);
    } catch (e) {
      return error(400, (e as Error).message);
    }
    if (project.id !== id) return error(400, 'Project id does not match the URL.');
    const data = JSON.stringify(project);
    if (data.length > MAX_PROJECT_BYTES) return error(413, 'Project is too large to save.');
    let thumb: string | null | undefined;
    if (body.thumb !== undefined && body.thumb !== null) {
      if (typeof body.thumb !== 'string' || !body.thumb.startsWith('data:image/') || body.thumb.length > MAX_THUMB_BYTES)
        return error(400, 'Invalid thumbnail.');
      thumb = body.thumb;
    }
    const { parts, components } = projectStats(project);
    // no thumbnail in the request keeps the stored one
    await env.DB.prepare(
      `INSERT INTO projects (user_id, id, name, updated_at, data, thumb, parts, components)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT (user_id, id) DO UPDATE SET
         name = excluded.name, updated_at = excluded.updated_at, data = excluded.data,
         thumb = COALESCE(excluded.thumb, projects.thumb), parts = excluded.parts, components = excluded.components`,
    )
      .bind(user.id, id, project.name, project.updatedAt, data, thumb ?? null, parts, components)
      .run();
    return json({ ok: true, updatedAt: project.updatedAt });
  }

  if (req.method === 'DELETE') {
    const r = await env.DB.prepare('DELETE FROM projects WHERE user_id = ? AND id = ?').bind(user.id, id).run();
    if (!r.meta.changes) return error(404, 'Project not found.');
    return json({ ok: true });
  }

  return error(405, 'Method not allowed');
}
