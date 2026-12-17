# Step 2: Auth

**Read first:** `../flows/auth.md`, `../conventions/backend.md`. Also `../conventions/testing.md` before writing tests.

## Scope

Register (creates the workspace), login, logout, `me`, session middleware, Origin check, rate limiting.

## Files (expected)

- `src/modules/auth/password.ts`: argon2id hash/verify + dummy hash for timing.
- `src/modules/auth/session.service.ts`: create (random token, hash), resolve (with sliding expiry), revoke.
- `src/modules/auth/auth.service.ts`: register (single transaction), login.
- `src/modules/auth/auth.schemas.ts`, `auth.routes.ts`.
- `src/http/middleware/require-auth.ts`, `origin-check.ts`, `rate-limit.ts` (Redis fixed window).
- Express `Request` type augmentation for `req.auth`.
- Wire it up in `createApp` deps and `server.ts`.
- Dependency: `pnpm --filter @documind/backend add argon2` (already allowed to build in `pnpm-workspace.yaml`).

## Acceptance

- All auth endpoints match the API table in `flows/auth.md`.
- Every test listed under "Must be tested" in `flows/auth.md` exists and passes.
- `pnpm typecheck && pnpm test` pass; `docs/status.md` updated.

## Not in this step

Password reset, email verification, OAuth, account deletion.
