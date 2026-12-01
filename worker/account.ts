/**
 * The signed-in user's account (docs/BACKEND.md §3): DELETE /api/account
 * removes the user and everything stored for them (projects, settings,
 * sessions), then clears the session cookie. Promised by the privacy policy
 * (public/privacy.html).
 */
import { SESSION_COOKIE, type User } from './auth';
import { cookie, error, json, sameOrigin } from './http';

export async function handleAccount(req: Request, env: Env, url: URL, user: User): Promise<Response> {
  if (req.method !== 'DELETE') return error(405, 'Method not allowed');
  if (!sameOrigin(req, url)) return error(403, 'Cross-site request refused.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM projects WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM user_settings WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
  return json({ ok: true }, 200, { 'set-cookie': cookie(url, SESSION_COOKIE, '', { maxAge: 0 }) });
}
