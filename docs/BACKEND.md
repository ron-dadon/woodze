# Woodze — Backend (accounts and cloud projects)

Session 18. Request: add a backend with **social login only (Google for
now)**; keep using the app **without signing in**, but **drop browser
storage**. Signed out, you work on one project at a time and keep it by
exporting / importing a file; there is no project list.

## 1. Stack (and why)

| Piece | Choice | Why |
|---|---|---|
| API | **Cloudflare Worker** (`worker/`) | free tier (100k requests/day), same deploy as the static app, no server to run |
| Database | **D1** (SQLite) | free tier (5 GB); a project is one JSON document, so one row per project is enough |
| Sign-in | **Google OAuth 2.0 / OpenID Connect, hand-written** (`worker/auth.ts`) | one provider, ~150 lines with Web Crypto; no auth library to configure, every step is visible and tested |
| Sessions | random 256-bit token in an `HttpOnly` cookie; only its SHA-256 hash is stored | a leaked database can't be replayed as sessions |
| Dev / test | `@cloudflare/vite-plugin` (one `npm run dev` runs app + Worker in `workerd` with a local D1), `@cloudflare/vitest-plugin` (Worker tests inside `workerd` with a fresh D1 per test) | everything runs offline, no Cloudflare account needed |

## 2. Data (`migrations/`)

* `users(id, google_sub UNIQUE, email, name, picture, created_at)` — `picture`
  is always NULL since Session 27 (not kept, privacy; 0003 cleared old ones)
* `sessions(token_hash PK, user_id, created_at, expires_at)` — 30 days.
* `projects(user_id, id, name, updated_at, data, thumb, parts, components,
  PRIMARY KEY(user_id, id))` — `data` is the project JSON (same shape as
  inside a `.woodze.json` file). The key includes the user, so project ids
  (generated in the browser) can never collide across accounts, and every
  query is scoped by `user_id`.

* `user_settings(user_id PK, data, updated_at)` (0002, Session 24) — one JSON
  document per account, validated by `userSettingsSchema`
  (`src/model/fasteners.ts`): today the user's custom fasteners.

Limits: project JSON ≤ 1.5 MB, thumbnail ≤ 200 KB (D1 rows max out at 2 MB),
settings ≤ 64 KB. The CI deploy applies new migrations before deploying.

## 3. API (`/api/*`, JSON)

| Method | Path | |
|---|---|---|
| GET | `/api/auth/me` | `{ user }` or `{ user: null }` |
| GET | `/api/auth/google?return=/path` | starts Google sign-in (redirect) |
| GET | `/api/auth/google/callback` | Google returns here; sets the session cookie, redirects back |
| POST | `/api/auth/logout` | ends the session |
| POST | `/api/auth/dev-login` | **local development only** (see §5) |
| GET | `/api/projects` | your project list (no project data) |
| GET | `/api/projects/:id` | one project |
| PUT | `/api/projects/:id` | create / replace (`{ project, thumb? }`; no `thumb` keeps the stored one) |
| DELETE | `/api/projects/:id` | delete |
| GET | `/api/settings` | your settings (`{ settings: { fasteners } }`; empty if none saved) |
| PUT | `/api/settings` | replace them (`{ settings }`, validated) |
| DELETE | `/api/account` | delete the account: user, projects, settings, sessions; clears the cookie (Session 26) |

* Uploaded projects are validated with the **same schema and integrity
  checks as file imports** (`src/model/projectSchema.ts`, shared by app and
  Worker).
* Everything except `/api/auth/*` needs a session (401 otherwise). Other
  users' projects answer 404, never 403 (no existence leak).
* CSRF: the cookie is `SameSite=Lax`, and every non-GET request must carry
  an `Origin` header equal to the site's own origin.

## 4. Google sign-in flow

1. `/api/auth/google` makes a random `state` and a PKCE `code_verifier`,
   keeps both in short-lived (10 min) `HttpOnly` cookies scoped to
   `/api/auth`, and redirects to Google (`openid email profile`,
   `code_challenge` = SHA-256 of the verifier).
2. Google redirects to `/api/auth/google/callback?code&state`. The Worker
   checks `state` against the cookie, exchanges the code (with the client
   secret and the verifier) at Google's token endpoint, then asks Google's
   userinfo endpoint who it is (`sub`, email, name, picture). Unverified
   emails are refused.
3. The user is created or updated by Google `sub`; a session row is created;
   the `woodze_session` cookie (`HttpOnly`, `Secure` except on localhost,
   `SameSite=Lax`, 30 days) is set; redirect to the `return` path (same-site
   paths only).

Secrets: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — `.dev.vars` locally
(git-ignored; template `.dev.vars.example`), `wrangler secret put` in
production.

## 5. Local development

* `npm run dev` — Vite + the Worker together on one origin; D1 lives in
  `.wrangler/state/`. Apply migrations once (and after adding one):
  `npm run db:migrate:local`.
* **Dev sign-in**: with `DEV_LOGIN=1` in `.dev.vars`, the sign-in screen also
  offers "Dev sign-in" (`POST /api/auth/dev-login`), which signs in a fake
  local user without Google. It only works when `DEV_LOGIN` is set **and** the
  request is to `localhost` / `127.0.0.1`; production never sets it.
* Real Google sign-in locally: create a *separate development* OAuth client
  in Google Cloud Console with redirect URI
  `http://localhost:5173/api/auth/google/callback` and put its id / secret in
  `.dev.vars`.

## 6. The app

* **Signed out**: one project in memory (starts as the example). The header
  says it isn't saved; leaving or opening another file warns if there are
  changes since the last export / import. The home screen offers Sign in with
  Google, New project, Open a file, the example.
* **Signed in**: the Projects page lists your projects from the API; edits
  autosave (debounced PUT, with the thumbnail).
* **Addresses** (`persistence/route.ts`, `ui/routing.ts`): the URL says
  which screen is open, so refresh, back / forward and bookmarks keep you
  where you were — `/` projects page (signed out: home screen), `/p/<id>` a
  project (signed in), `/edit` the editor signed out. Switching screens or
  projects pushes a history entry; back to `/` saves first, like the app's
  own Projects button. A `/p/<id>` that can't be loaded (deleted, someone
  else's) shows the projects page with a message. Before Session 23 startup
  always opened the most recent project, even when refreshing the projects
  page. The Worker / Vite serve `index.html` for these paths (SPA fallback).
  Built asset URLs are absolute (`base: '/'` in `vite.config.ts`): with the
  old relative `./assets/…`, a refresh on `/p/<id>` asked for
  `/p/assets/…`, got `index.html` back from the fallback, and failed with
  "Failed to load module script" (Session 25; dev mode never showed it).
* **Browser storage dropped**: nothing is written to IndexedDB any more.
  Projects saved there by earlier versions are not migrated (the user chose
  not to keep them, Session 18 follow-up); the IndexedDB code and Dexie are
  gone.

## 6b. Privacy policy, terms, accessibility statement

Static pages in `public/` — `privacy.html`, `terms.html`,
`accessibility.html` (Session 27; DESIGN §10b), `legal.css` — no
script, so Google's OAuth app verification (branding: home page, privacy
policy and terms links) and people without JavaScript can read them.
Addresses: https://woodze.dadonlabs.com/privacy and `/terms` (Workers Assets
serves `privacy.html` at `/privacy` and redirects `/privacy.html` there; the
dev server gets the same through a small plugin in `vite.config.ts`). Linked
from both home screens' footer, the sign-in card, and `index.html`'s
`<noscript>`. Operator named only as "Woodze", contact
woodze@dadonlabs.com, Israeli law (user's choices, Session 26).

The privacy policy states facts about the code; keep them true when changing
it: what is stored (§2 above), the cookies, no browser storage except the
sign-in hand-over, no analytics, Cloudflare + Google as the only processors,
in-app account deletion (`DELETE /api/account`, account menu), sessions 30
days, logs kept days, D1 backups up to 30 days. It also carries Google's
required Limited Use statement. The internal record of processing, how to
answer an email request, and the breach plan are in `docs/PRIVACY-RECORDS.md`.
The Google profile picture is not stored (Session 27), so the app makes no
requests to Google outside sign-in.

## 7. Deploying

**Live**: https://woodze.dadonlabs.com (Session 21, a Workers Custom Domain
on the user's Cloudflare zone `dadonlabs.com`; Cloudflare manages its DNS
record and certificate; `routes` in `wrangler.jsonc`). The original
https://woodze.rondadon1-6c5.workers.dev (Session 19) still serves too. D1
`woodze` (`c4b60c16-…`, region EEUR), Google secrets set on the Worker.
Deploys happen automatically from GitHub (below); `npm run deploy` from a
logged-in machine still works for a manual deploy.

### Automatic deploys (GitHub Actions, `.github/workflows/ci.yml` + `deploy.yml`)

Repo: https://github.com/ron-dadon/woodze (default branch `master`, ruleset
requires PRs; the admin can bypass).

* **check** job (`ci.yml`, workflow "CI") — every pull request and every push to `master`:
  `npm ci`, `npm run lint` (oxlint), `npm run typecheck` (app + Worker),
  `npm test` (app + Worker tests in `workerd`), `vite build`.
* **deploy** job (`deploy.yml`, workflow "Deploy") — started by a successful
  CI run on `master` (merge, push or a manual CI run), never by a pull
  request, so PRs don't list a skipped deploy check. Checks out the exact
  commit CI tested, then applies pending D1 migrations (`wrangler d1 migrations apply woodze
  --remote`), then `npm run deploy`. Runs in the `production` GitHub
  environment; one deploy at a time (newer pushes queue).
* Repository secrets it needs:
  * `CLOUDFLARE_API_TOKEN` — a Cloudflare API token with an Account policy
    (this account only): **Workers Scripts: Edit**, **D1: Edit**; and a Zone
    policy (zone `dadonlabs.com` only) for the custom domain: **Workers
    Routes: Edit**, **DNS: Edit**, **Zone: Read**.
  * `CLOUDFLARE_ACCOUNT_ID` — the account id (dashboard → Workers & Pages,
    right side, or `npx wrangler whoami`).
* The Google secrets stay on the Worker (set once with `wrangler secret
  put`); deploys don't touch them.

First-time setup, for reference:

```bash
npx wrangler d1 create woodze          # put the id into wrangler.jsonc
npm run db:migrate:remote
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npm run deploy
```

The production Google OAuth client needs a redirect URI per address:
`https://woodze.dadonlabs.com/api/auth/google/callback` and
`https://woodze.rondadon1-6c5.workers.dev/api/auth/google/callback`
(the Worker builds the callback from the request's own origin)
(note the account subdomain is `rondadon1-6c5`, not the `rondadon1` the
dashboard shows). `wrangler.jsonc` sets `workers_dev: true` so the deploy
enables that address; a brand-new workers.dev name took ~40 s to resolve.
