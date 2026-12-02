import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index';
import { safeReturnPath, upsertGoogleUser } from './auth';

const ORIGIN = 'http://localhost:5173';

/** Call the Worker like the browser would (same-origin, optional session cookie). */
async function call(path: string, init: RequestInit & { cookie?: string; origin?: string | null; base?: string } = {}) {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set('cookie', init.cookie);
  const origin = init.origin === undefined ? ORIGIN : init.origin;
  if (origin && init.method && init.method !== 'GET') headers.set('origin', origin);
  return worker.fetch(new Request(`${init.base ?? ORIGIN}${path}`, { ...init, headers, redirect: 'manual' }), env);
}

/** name=value of the cookie a response sets */
function setCookie(res: Response, name: string): string | null {
  for (const c of res.headers.getSetCookie()) if (c.startsWith(`${name}=`)) return c.split(';')[0];
  return null;
}

async function devLogin(email = 'a@example.com'): Promise<string> {
  const res = await call('/api/auth/dev-login', { method: 'POST', body: JSON.stringify({ email, name: email }) });
  expect(res.status).toBe(200);
  return setCookie(res, 'woodze_session')!;
}

function project(id = 'prj_1', name = 'Stool') {
  const now = new Date().toISOString();
  return {
    id,
    name,
    units: 'mm',
    rootId: 'asm_root',
    createdAt: now,
    updatedAt: now,
    definitions: {
      asm_root: { kind: 'assembly', id: 'asm_root', name: 'Scene', isComponent: false, joints: [], children: [{ id: 'i1', defId: 'part_1', position: [0, 19, 0], rotation: [0, 0, 0, 1] }] },
      part_1: { kind: 'part', id: 'part_1', name: '2x4', partType: 'board', length: 600, width: 89, thickness: 38, material: 'pine' },
    },
  };
}

const put = (cookie: string, p: unknown, thumb?: string, id = (p as { id: string }).id) =>
  call(`/api/projects/${id}`, { method: 'PUT', cookie, body: JSON.stringify({ project: p, thumb }) });

afterEach(() => vi.restoreAllMocks());

describe('sessions', () => {
  it('reports no user when signed out, and refuses project calls', async () => {
    const me = await (await call('/api/auth/me')).json<{ user: unknown; devLogin: boolean }>();
    expect(me.user).toBeNull();
    expect(me.devLogin).toBe(true);
    expect((await call('/api/projects')).status).toBe(401);
  });

  it('dev sign-in creates a session; logout ends it', async () => {
    const cookie = await devLogin();
    const me = await (await call('/api/auth/me', { cookie })).json<{ user: { email: string } }>();
    expect(me.user.email).toBe('a@example.com');
    const out = await call('/api/auth/logout', { method: 'POST', cookie });
    expect(out.status).toBe(200);
    expect((await (await call('/api/auth/me', { cookie })).json<{ user: unknown }>()).user).toBeNull();
  });

  it('stores only a hash of the session token', async () => {
    const cookie = await devLogin();
    const token = decodeURIComponent(cookie.split('=')[1]);
    const rows = await env.DB.prepare('SELECT token_hash FROM sessions').all<{ token_hash: string }>();
    expect(rows.results.some((r) => r.token_hash === token)).toBe(false);
    expect(rows.results.every((r) => /^[0-9a-f]{64}$/.test(r.token_hash))).toBe(true);
  });

  it('dev sign-in is refused on a non-localhost host', async () => {
    const res = await call('/api/auth/dev-login', { method: 'POST', base: 'https://woodze.example', origin: 'https://woodze.example', body: '{}' });
    expect(res.status).toBe(404);
  });
});

describe('Google sign-in', () => {
  it('redirects to Google with state + PKCE, then signs in on the callback', async () => {
    const start = await call('/api/auth/google?return=/projects');
    expect(start.status).toBe(302);
    const to = new URL(start.headers.get('location')!);
    expect(to.origin + to.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(to.searchParams.get('client_id')).toBe('test-client-id');
    expect(to.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/google/callback`);
    expect(to.searchParams.get('code_challenge_method')).toBe('S256');
    const state = to.searchParams.get('state')!;
    const cookies = ['woodze_oauth_state', 'woodze_oauth_verifier', 'woodze_oauth_return'].map((n) => setCookie(start, n)).join('; ');

    const google = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = String(input instanceof Request ? input.url : input);
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at-123' });
      if (u.startsWith('https://openidconnect.googleapis.com/v1/userinfo'))
        return Response.json({ sub: 'g-42', email: 'ron@example.com', email_verified: true, name: 'Ron' });
      return new Response('unexpected', { status: 500 });
    });
    const cb = await call(`/api/auth/google/callback?code=abc&state=${state}`, { cookie: cookies });
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toBe('/projects');
    const session = setCookie(cb, 'woodze_session')!;
    expect(session).toBeTruthy();
    // the code exchange carried the PKCE verifier and the secret
    const tokenCall = google.mock.calls.find((c) => String(c[0]).includes('oauth2.googleapis.com'))!;
    const sent = new URLSearchParams(String((tokenCall[1] as RequestInit).body));
    expect(sent.get('code_verifier')).toBeTruthy();
    expect(sent.get('client_secret')).toBe('test-client-secret');

    const me = await (await call('/api/auth/me', { cookie: session })).json<{ user: { email: string; name: string } }>();
    expect(me.user).toMatchObject({ email: 'ron@example.com', name: 'Ron' });
  });

  it('rejects a callback whose state does not match', async () => {
    const start = await call('/api/auth/google');
    const cookies = ['woodze_oauth_state', 'woodze_oauth_verifier'].map((n) => setCookie(start, n)).join('; ');
    const google = vi.spyOn(globalThis, 'fetch');
    const cb = await call('/api/auth/google/callback?code=abc&state=forged', { cookie: cookies });
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toContain('signin_error=state');
    expect(setCookie(cb, 'woodze_session')).toBeNull();
    expect(google).not.toHaveBeenCalled();
  });

  it('only returns to same-site paths', () => {
    expect(safeReturnPath('/projects')).toBe('/projects');
    expect(safeReturnPath('//evil.com')).toBe('/');
    expect(safeReturnPath('https://evil.com')).toBe('/');
    expect(safeReturnPath(null)).toBe('/');
  });
});

describe('projects', () => {
  it('saves, lists, loads, keeps the thumbnail, deletes', async () => {
    const cookie = await devLogin();
    expect((await put(cookie, project(), 'data:image/jpeg;base64,AAAA')).status).toBe(200);
    const list = await (await call('/api/projects', { cookie })).json<{ projects: { id: string; parts: number; thumb: string }[] }>();
    expect(list.projects).toHaveLength(1);
    expect(list.projects[0]).toMatchObject({ id: 'prj_1', parts: 1, thumb: 'data:image/jpeg;base64,AAAA' });

    // saving again without a thumbnail keeps the old one
    expect((await put(cookie, { ...project(), name: 'Stool v2' })).status).toBe(200);
    const again = await (await call('/api/projects', { cookie })).json<{ projects: { name: string; thumb: string }[] }>();
    expect(again.projects[0]).toMatchObject({ name: 'Stool v2', thumb: 'data:image/jpeg;base64,AAAA' });

    const one = await (await call('/api/projects/prj_1', { cookie })).json<{ project: { name: string } }>();
    expect(one.project.name).toBe('Stool v2');

    expect((await call('/api/projects/prj_1', { method: 'DELETE', cookie })).status).toBe(200);
    expect((await call('/api/projects/prj_1', { cookie })).status).toBe(404);
  });

  it("can't see or delete another user's project", async () => {
    const a = await devLogin('a@example.com');
    const b = await devLogin('b@example.com');
    await put(a, project());
    expect((await call('/api/projects/prj_1', { cookie: b })).status).toBe(404);
    expect((await call('/api/projects/prj_1', { method: 'DELETE', cookie: b })).status).toBe(404);
    const list = await (await call('/api/projects', { cookie: b })).json<{ projects: unknown[] }>();
    expect(list.projects).toHaveLength(0);
    // b can use the same project id without touching a's copy
    await put(b, project('prj_1', "B's"));
    const aOne = await (await call('/api/projects/prj_1', { cookie: a })).json<{ project: { name: string } }>();
    expect(aOne.project.name).toBe('Stool');
  });

  it('validates uploads like a file import', async () => {
    const cookie = await devLogin();
    const broken = project();
    (broken.definitions.asm_root.children[0] as { defId: string }).defId = 'missing';
    const r1 = await put(cookie, broken);
    expect(r1.status).toBe(400);
    expect((await r1.json<{ error: string }>()).error).toMatch(/missing definition/);
    expect((await put(cookie, project('prj_1'), undefined, 'prj_other')).status).toBe(400);
    expect((await put(cookie, project(), 'javascript:alert(1)')).status).toBe(400);
  });

  it('refuses cross-site writes', async () => {
    const cookie = await devLogin();
    const res = await call('/api/projects/prj_1', { method: 'PUT', cookie, origin: 'https://evil.example', body: JSON.stringify({ project: project() }) });
    expect(res.status).toBe(403);
    const none = await call('/api/projects/prj_1', { method: 'DELETE', cookie, origin: null });
    expect(none.status).toBe(403);
  });
});

describe('settings', () => {
  const fastener = { id: 'my:1', type: 'screw', name: 'Spax 4 × 45', diameter: 4, length: 45, custom: true };
  const putSettings = (cookie: string, settings: unknown, origin?: string | null) =>
    call('/api/settings', { method: 'PUT', cookie, origin, body: JSON.stringify({ settings }) });

  it('needs a session', async () => {
    expect((await call('/api/settings')).status).toBe(401);
  });

  it('starts empty, saves custom fasteners, keeps them per user', async () => {
    const a = await devLogin('a@example.com');
    const b = await devLogin('b@example.com');
    const empty = await (await call('/api/settings', { cookie: a })).json<{ settings: { fasteners: unknown[] } }>();
    expect(empty.settings.fasteners).toEqual([]);
    expect((await putSettings(a, { fasteners: [fastener] })).status).toBe(200);
    const got = await (await call('/api/settings', { cookie: a })).json<{ settings: { fasteners: unknown[] } }>();
    expect(got.settings.fasteners).toEqual([fastener]);
    const other = await (await call('/api/settings', { cookie: b })).json<{ settings: { fasteners: unknown[] } }>();
    expect(other.settings.fasteners).toEqual([]);
  });

  it('keeps the preferred units alongside the fasteners', async () => {
    const a = await devLogin('units@example.com');
    expect((await putSettings(a, { fasteners: [fastener], units: 'in' })).status).toBe(200);
    const got = await (await call('/api/settings', { cookie: a })).json<{ settings: { fasteners: unknown[]; units?: string } }>();
    expect(got.settings).toEqual({ fasteners: [fastener], units: 'in' });
    expect((await putSettings(a, { fasteners: [], units: 'cm' })).status).toBe(400);
  });

  it('validates, and refuses cross-site writes', async () => {
    const a = await devLogin();
    expect((await putSettings(a, { fasteners: [{ ...fastener, diameter: -1 }] })).status).toBe(400);
    expect((await putSettings(a, { fasteners: [{ ...fastener, type: 'rivet' }] })).status).toBe(400);
    expect((await putSettings(a, { fasteners: [fastener] }, 'https://evil.example')).status).toBe(403);
  });
});

describe('account', () => {
  const put = (cookie: string, id = 'prj_1') => call(`/api/projects/${id}`, { method: 'PUT', cookie, body: JSON.stringify({ project: project(id) }) });

  it('needs a session', async () => {
    expect((await call('/api/account', { method: 'DELETE' })).status).toBe(401);
  });

  it('refuses cross-site deletes', async () => {
    const a = await devLogin();
    expect((await call('/api/account', { method: 'DELETE', cookie: a, origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('/api/account', { method: 'DELETE', cookie: a, origin: null })).status).toBe(403);
    expect((await call('/api/auth/me', { cookie: a })).status).toBe(200);
  });

  it('deletes the user with their projects, settings and sessions; others untouched', async () => {
    const a = await devLogin('a@example.com');
    const b = await devLogin('b@example.com');
    expect((await put(a)).status).toBe(200);
    expect((await put(b)).status).toBe(200);
    await call('/api/settings', { method: 'PUT', cookie: a, body: JSON.stringify({ settings: { fasteners: [] } }) });

    const res = await call('/api/account', { method: 'DELETE', cookie: a });
    expect(res.status).toBe(200);
    expect(setCookie(res, 'woodze_session')).toBe('woodze_session=');

    const me = await (await call('/api/auth/me', { cookie: a })).json<{ user: unknown }>();
    expect(me.user).toBeNull();
    const left = async (sql: string) => (await env.DB.prepare(sql).bind('dev:a@example.com').first<{ n: number }>())!.n;
    expect(await left('SELECT COUNT(*) AS n FROM users WHERE google_sub = ?')).toBe(0);
    for (const t of ['projects', 'user_settings', 'sessions'])
      expect(await left(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id NOT IN (SELECT id FROM users) OR user_id IN (SELECT id FROM users WHERE google_sub = ?)`)).toBe(0);
    expect((await call('/api/projects/prj_1', { cookie: b })).status).toBe(200);
  });
});

describe('google profile', () => {
  it('keeps email and name but not the profile picture address', async () => {
    const id = await upsertGoogleUser(env, { sub: 'g-pic', email: 'p@example.com', name: 'Pat', picture: 'https://lh3.googleusercontent.com/x' });
    const row = await env.DB.prepare('SELECT email, name, picture FROM users WHERE id = ?').bind(id).first();
    expect(row).toEqual({ email: 'p@example.com', name: 'Pat', picture: null });
  });
});
