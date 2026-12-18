# Auth flow

**Read when:** working on registration, login, sessions, cookies, `requireAuth`, or CSRF/rate limiting. **Owns:** auth design and API contract (D-24, D-25).

## Design

- Passwords: argon2id (`argon2` package, default params). Length 8–128 characters. Never logged.
- Email: trimmed and lower-cased before any lookup or insert (the DB also rejects non-lowercase).
- Session token: 32 random bytes (`crypto.randomBytes`), base64url, sent only in the cookie. The DB stores `sha256(token)` hex in `sessions.token_hash`, so a database leak doesn't expose live sessions.
- Cookie `dm_session`: `httpOnly`, `SameSite=Lax`, `Secure` when `NODE_ENV=production`, `Path=/`, `Max-Age` = `SESSION_TTL_DAYS`.
- Sliding expiry: on an authenticated request, if `last_seen_at` is older than 1 day, extend `expires_at` and reset the cookie. (Throttled so we don't write on every request.)
- Expired sessions are rejected and deleted when encountered; the sweeper also deletes expired rows (Step 4).
- Same-site: the browser only talks to Next.js; Next.js proxies `/api/*` to Express (D-25). No CORS in MVP.
- CSRF: SameSite=Lax plus an `Origin` check. Every non-GET/HEAD request whose `Origin` header is present and not equal to `APP_ORIGIN` gets 403. (The proxy forwards the browser's Origin.)
- Rate limit (D-34): login and register share two fixed-window counters in Redis, per 15 minutes: 10 attempts per IP + email and 50 attempts per IP (stops spraying many emails). 429 `RATE_LIMITED` with `Retry-After`.
  - Only failed logins count: hits are counted before the handler (so parallel requests can't slip past) and refunded when login succeeds. Every register attempt counts. After 10 failures even the right password gets 429 until the window ends.
  - Keys: the email part is HMAC-SHA256 with `RATE_LIMIT_SECRET`, so Redis keys can't be matched against a list of emails. IPv6 clients are grouped by /64; IPv4-mapped addresses count as IPv4.
  - Redis failure: request-path Redis uses its own connection that fails fast (no offline queue), plus a 1 s timeout per call, so login/register return 500 rather than hanging or going unlimited.
- Client IP: Express `trust proxy` comes from `TRUST_PROXY` (default `loopback`), so `X-Forwarded-For` is honored only from the listed peers: IPs, CIDR subnets, the presets `loopback`/`linklocal`/`uniquelocal`, or a hop count. `true` (trust everyone) is refused at startup. When the proxy runs on another container or host, set `TRUST_PROXY` to its address or subnet, never wider than the network only the proxy can reach. The Next.js proxy (`apps/web/server/api-proxy.ts`, D-44) **sets `X-Forwarded-For` to the browser's IP, overwriting any value the client sent**; without that, every user would share one rate-limit bucket (and a client could choose its own IP). `next.config` rewrites can't do this: they forward the client's header unchanged. The proxy builds the upstream URL as the API origin plus the request path, never by URL resolution, so `/api//other.host/...` can't send the cookie elsewhere. The API logs a warning once per process when a trusted proxy sends a request without the header.

## Registration

One transaction: create user → create workspace (`name = "<name>'s workspace"`, type PERSONAL) → create session. Return the user, then set the cookie.
Duplicate email → 409 `EMAIL_TAKEN`. (This reveals that an account exists. Accepted for MVP UX; registration is rate-limited.)

## Login

Look up the user by normalized email. If missing, still run an argon2 verify against a fixed dummy hash, to keep timing similar. On failure return 401 `INVALID_CREDENTIALS` with the same message for "no user" and "wrong password".

## `requireAuth` middleware

Reads the cookie → hashes it → loads the session + user + workspace in one query → rejects if missing or expired (401) → sets `req.auth = { userId, workspaceId, sessionId }`. Every protected route uses `req.auth.workspaceId` for scoping; never a workspace ID from the request.

## API

| Method | Path | Body | Success |
|---|---|---|---|
| POST | `/auth/register` | `{ email, password, name }` | 201 `{ user }` + cookie |
| POST | `/auth/login` | `{ email, password }` | 200 `{ user }` + cookie |
| POST | `/auth/logout` | none | 204; deletes the session row, clears the cookie. Not behind `requireAuth`: also 204 with no or a stale cookie |
| GET | `/auth/me` | none | 200 `{ user, workspace }` or 401 |

`user` = `{ id, email, name }`. Paths are relative to the Express app; the browser calls them as `/api/auth/...` through the Next.js proxy.

## Must be tested

Register creates exactly one workspace; duplicate email 409; login wrong password and unknown email give identical 401s; logout invalidates the session server-side; expired session 401; Origin mismatch 403; rate limit 429; the cookie is never readable from JS (httpOnly flag present).
