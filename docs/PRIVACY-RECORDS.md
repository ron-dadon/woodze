# Woodze — privacy records and breach plan

Internal records kept for privacy law (GDPR Art. 30 record of processing,
Art. 33/34 breach handling; Israel's Privacy Protection Law and its Data
Security Regulations). The public side is `public/privacy.html`; this file
is the operator's own record. Keep both true when the code changes
(BACKEND.md §6b lists the facts the policy depends on).

Last reviewed: 1 December 2026 (Session 27).

## 1. Record of processing

| | |
|---|---|
| **Controller** | Woodze (operator), contact woodze@dadonlabs.com. Governing law: Israel. |
| **Purpose** | Run the Woodze design app for signed-in users: sign-in, saving projects and settings, showing them on any device. Keep the service secure. |
| **People** | Users who sign in with Google. Signed-out users: no personal data stored. |
| **Data** | Google account id (`sub`), email, name; projects (design JSON, name, preview image, part counts, edit time); settings (custom fasteners, preferred units); session records (SHA-256 of the token, created / expires). Request logs at the host: IP address, user agent, URL, time, errors. No special-category data. Google sends a picture URL; it is not stored (since Session 27). |
| **Legal basis** | Contract / user's request (GDPR 6(1)(b)) for the account and projects; legitimate interest (6(1)(f)) for security logs. |
| **Recipients (processors)** | Cloudflare, Inc. — hosting, Workers, D1 database (region EEUR), logs; covered by Cloudflare's self-serve Data Processing Addendum (part of its terms), with Standard Contractual Clauses / EU-US Data Privacy Framework for transfers. Google LLC — sign-in only (independent controller for the Google account). |
| **Transfers** | Through the processors above (EU, US, Cloudflare's global network). |
| **Retention** | Account, projects, settings: until the user deletes them or the account. Sessions: 30 days, sign-out or deletion. Host logs: a few days (Workers Logs retention). D1 point-in-time backups (Time Travel): up to 30 days. |
| **Security** | HTTPS only; random 256-bit session tokens, only their hash stored; `HttpOnly`, `Secure`, `SameSite=Lax` cookie; every query scoped to the signed-in user; non-GET requests must carry the site's own `Origin`; uploads validated by schema and size limits; secrets only as Worker secrets; the owner's Cloudflare and GitHub accounts must use 2-factor sign-in (check it is on); CI deploy token limited to this account / zone. |
| **Data subject requests** | In app: export (per project), delete project, delete account (`DELETE /api/account`). By email: copy of data, objection, deletion when the user can't sign in. Answer within 30 days. |

### Handling an email request

1. Confirm the request comes from the account's email address (reply to that
   address, never to another).
2. Find the user: `npx wrangler d1 execute woodze --remote --command
   "SELECT id, email, created_at FROM users WHERE email = '<email>'"`.
3. Copy of data: export the `users`, `projects` and `user_settings` rows for
   that `id` and send them to the account's email address.
4. Deletion: the same four deletes as `worker/account.ts`, in that order
   (projects, user_settings, sessions, users), with `--remote`.
5. Note the date and what was done in a private log (not in this repo).

## 2. Breach plan

A breach is any unauthorised access to, loss of, or disclosure of user data:
for example a leaked Cloudflare or GitHub credential, a bug that shows one
user another's projects, or the database being exposed.

1. **Contain (same day).** Rotate what may be exposed: Cloudflare API tokens
   (dashboard → API Tokens), the GitHub `CLOUDFLARE_API_TOKEN` secret, the
   Google client secret (`wrangler secret put GOOGLE_CLIENT_SECRET`). To end
   every session: `npx wrangler d1 execute woodze --remote --command "DELETE
   FROM sessions"`. Fix or roll back the code (`npx wrangler rollback`).
2. **Assess.** What data, how many users, since when, whether it was
   actually accessed (Workers Logs, Cloudflare audit log, GitHub audit log).
   Write it down with times.
3. **Notify the authority within 72 hours** of becoming aware, unless the
   breach is unlikely to put anyone at risk (then record why):
   * Israel: Privacy Protection Authority (gov.il), as the Data Security
     Regulations require for a serious security incident.
   * EU users affected: the supervisory authority where they live (no EU
     lead authority, since Woodze has no EU establishment).
4. **Tell affected users** without undue delay if there is a high risk to
   them: email from woodze@dadonlabs.com saying what happened, what data,
   what was done, and what they can do.
5. **Record and learn.** Keep the record (even when nobody is notified),
   and add a test or check that would have caught it.

## 3. Review

Review this file and the privacy policy when a new kind of data, a new
provider or a new feature touching accounts is added, and at least once a
year.
