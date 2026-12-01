/**
 * The signed-in user's settings (docs/BACKEND.md §3): GET / PUT /api/settings.
 * One small JSON document, validated with the same schema the app uses.
 */
import { userSettingsSchema } from '../src/model/fasteners';
import { error, json, sameOrigin } from './http';
import type { User } from './auth';

export const MAX_SETTINGS_BYTES = 64_000;

export async function handleSettings(req: Request, env: Env, url: URL, user: User): Promise<Response> {
  if (req.method === 'GET') {
    const row = await env.DB.prepare('SELECT data FROM user_settings WHERE user_id = ?').bind(user.id).first<{ data: string }>();
    const parsed = userSettingsSchema.safeParse(row ? JSON.parse(row.data) : {});
    return json({ settings: parsed.success ? parsed.data : userSettingsSchema.parse({}) });
  }
  if (req.method === 'PUT') {
    if (!sameOrigin(req, url)) return error(403, 'Cross-site request refused.');
    const text = await req.text();
    if (text.length > MAX_SETTINGS_BYTES) return error(413, 'Settings are too large.');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return error(400, 'Not JSON.');
    }
    const parsed = userSettingsSchema.safeParse((body as { settings?: unknown })?.settings);
    if (!parsed.success) return error(400, `Invalid settings: ${parsed.error.issues[0]?.message ?? 'bad data'}`);
    await env.DB.prepare(
      `INSERT INTO user_settings (user_id, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    )
      .bind(user.id, JSON.stringify(parsed.data), new Date().toISOString())
      .run();
    return json({ settings: parsed.data });
  }
  return error(405, 'Method not allowed');
}
