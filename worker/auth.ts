/**
 * Google sign-in (OAuth 2.0 authorization code + PKCE, OpenID Connect
 * userinfo) and cookie sessions. docs/BACKEND.md §4.
 */
import { base64url, cookie, error, isLocalhost, json, randomToken, readCookie, redirect, sameOrigin, sha256, sha256Hex } from './http';

export const SESSION_COOKIE = 'woodze_session';
const STATE_COOKIE = 'woodze_oauth_state';
const VERIFIER_COOKIE = 'woodze_oauth_verifier';
const RETURN_COOKIE = 'woodze_oauth_return';
const SESSION_DAYS = 30;
const OAUTH_COOKIE_SECONDS = 600;

export const GOOGLE = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  userinfo: 'https://openidconnect.googleapis.com/v1/userinfo',
};

export interface User {
  id: string;
  email: string;
  name: string;
  picture: string | null;
}

interface GoogleProfile {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

const callbackUrl = (url: URL) => `${url.origin}/api/auth/google/callback`;

/** Only same-site paths ("/x", never "//evil.com" or "https://…"). */
export function safeReturnPath(p: string | null): string {
  if (!p || !p.startsWith('/') || p.startsWith('//') || p.startsWith('/\\')) return '/';
  return p;
}

// ------------------------------------------------------------------ sessions

/** The signed-in user for this request, or null. */
export async function currentUser(req: Request, env: Env): Promise<User | null> {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.picture, s.expires_at AS expiresAt
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`,
  )
    .bind(await sha256Hex(token))
    .first<User & { expiresAt: string }>();
  if (!row || row.expiresAt < new Date().toISOString()) return null;
  return { id: row.id, email: row.email, name: row.name, picture: row.picture };
}

async function startSession(env: Env, url: URL, userId: string): Promise<string> {
  const token = randomToken(32);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400_000);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256Hex(token), userId, now.toISOString(), expires.toISOString())
    .run();
  // housekeeping: drop this user's expired sessions
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(userId, now.toISOString()).run();
  return cookie(url, SESSION_COOKIE, token, { maxAge: SESSION_DAYS * 86400 });
}

/**
 * Create or update the user for a Google account; returns the user id.
 * The Google profile picture is deliberately not kept (Session 27): showing
 * it would make every viewer's browser contact Google; the app shows an
 * initial instead. The column stays for older rows (cleared by 0003).
 */
export async function upsertGoogleUser(env: Env, p: Required<Pick<GoogleProfile, 'sub' | 'email'>> & GoogleProfile): Promise<string> {
  const existing = await env.DB.prepare('SELECT id FROM users WHERE google_sub = ?').bind(p.sub).first<{ id: string }>();
  const name = p.name?.trim() || p.email;
  if (existing) {
    await env.DB.prepare('UPDATE users SET email = ?, name = ?, picture = ? WHERE id = ?')
      .bind(p.email, name, null, existing.id)
      .run();
    return existing.id;
  }
  const id = `usr_${randomToken(12)}`;
  await env.DB.prepare('INSERT INTO users (id, google_sub, email, name, picture, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, p.sub, p.email, name, null, new Date().toISOString())
    .run();
  return id;
}

// ------------------------------------------------------------------ routes

export async function handleAuth(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;

  if (path === '/api/auth/me' && req.method === 'GET') {
    const user = await currentUser(req, env);
    return json({ user, devLogin: devLoginEnabled(env, url), google: !!env.GOOGLE_CLIENT_ID });
  }

  if (path === '/api/auth/google' && req.method === 'GET') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return error(503, 'Google sign-in is not configured on this server.');
    const state = randomToken(24);
    const verifier = randomToken(48);
    const challenge = base64url(await sha256(verifier));
    const target = new URL(GOOGLE.authorize);
    target.search = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: callbackUrl(url),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    const opts = { maxAge: OAUTH_COOKIE_SECONDS, path: '/api/auth' };
    return redirect(target.toString(), [
      cookie(url, STATE_COOKIE, state, opts),
      cookie(url, VERIFIER_COOKIE, verifier, opts),
      cookie(url, RETURN_COOKIE, safeReturnPath(url.searchParams.get('return')), opts),
    ]);
  }

  if (path === '/api/auth/google/callback' && req.method === 'GET') {
    const clear = [STATE_COOKIE, VERIFIER_COOKIE, RETURN_COOKIE].map((n) => cookie(url, n, '', { maxAge: 0, path: '/api/auth' }));
    const back = safeReturnPath(readCookie(req, RETURN_COOKIE));
    const fail = (why: string) => redirect(`${back}${back.includes('?') ? '&' : '?'}signin_error=${encodeURIComponent(why)}`, clear);
    if (url.searchParams.get('error')) return fail('cancelled');
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const expected = readCookie(req, STATE_COOKIE);
    const verifier = readCookie(req, VERIFIER_COOKIE);
    if (!code || !state || !expected || state !== expected || !verifier) return fail('state');
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return fail('config');

    const tokenRes = await fetch(GOOGLE.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: callbackUrl(url),
        grant_type: 'authorization_code',
        code_verifier: verifier,
      }),
    });
    if (!tokenRes.ok) return fail('token');
    const { access_token } = (await tokenRes.json()) as { access_token?: string };
    if (!access_token) return fail('token');

    const infoRes = await fetch(GOOGLE.userinfo, { headers: { authorization: `Bearer ${access_token}` } });
    if (!infoRes.ok) return fail('profile');
    const profile = (await infoRes.json()) as GoogleProfile;
    if (!profile.sub || !profile.email || profile.email_verified === false) return fail('email');

    const userId = await upsertGoogleUser(env, { ...profile, sub: profile.sub, email: profile.email });
    return redirect(back, [...clear, await startSession(env, url, userId)]);
  }

  if (path === '/api/auth/logout' && req.method === 'POST') {
    if (!sameOrigin(req, url)) return error(403, 'Cross-site request refused.');
    const token = readCookie(req, SESSION_COOKIE);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
    return json({ ok: true }, 200, { 'set-cookie': cookie(url, SESSION_COOKIE, '', { maxAge: 0 }) });
  }

  if (path === '/api/auth/dev-login' && req.method === 'POST') {
    // local development only: a fake account, no Google (docs/BACKEND.md §5)
    if (!devLoginEnabled(env, url)) return error(404, 'Not found');
    if (!sameOrigin(req, url)) return error(403, 'Cross-site request refused.');
    const body = (await req.json().catch(() => ({}))) as { email?: string; name?: string };
    const email = (body.email || 'dev@localhost').slice(0, 200);
    const userId = await upsertGoogleUser(env, { sub: `dev:${email}`, email, name: body.name || 'Dev user' });
    return json({ ok: true }, 200, { 'set-cookie': await startSession(env, url, userId) });
  }

  return error(404, 'Not found');
}

/** Dev sign-in needs DEV_LOGIN=1 AND a localhost request — never true in production. */
export function devLoginEnabled(env: Env, url: URL): boolean {
  return env.DEV_LOGIN === '1' && isLocalhost(url);
}
