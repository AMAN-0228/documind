# Project status

**Read when:** always, at the start of every session. **Owns:** current progress and next action only.
**Last updated:** 17 Dec 2026

## Current stage

MVP implementation. Step 2 done; **next: Step 3 (upload)**, see `plan/step-03-upload.md`.

## Steps

| Step | Scope | Status |
|---|---|---|
| 1 | Monorepo, Docker Compose, Prisma schema + init migration, Express skeleton, `/health`, worker entry, CI | Done |
| 2 | Auth: register (+ workspace), login, logout, me, sessions | Done |
| 3 | Upload: storage, validation, document + job creation, enqueue, list/get | Not started |
| 4 | Worker: extraction, chunking, Ollama embeddings, idempotent write, retries, sweeper | Not started |
| 5 | Retrieval + chat: vector search, prompt, Gemini SSE streaming, citations, history | Not started |
| 6 | Deletion: soft delete, job cancellation, cleanup/purge | Not started |
| 7 | Frontend: auth pages, documents page, chat with citations | Not started |
| 8 | Hardening: integration tests, README, MVP acceptance flow end to end | Not started |

## What exists in code

- `apps/backend`: config validation (`src/config/env.ts`), logger, Prisma client factory, Redis factory, `AppError` + error handler, `GET /health` (DB + Redis with timeouts), queue definition, worker stub that fails jobs with "not implemented".
- Schema: all MVP tables + `sessions`; migration `20261217000000_init` (pgvector extension, HNSW index, check constraints).
- Auth (`src/modules/auth/`): argon2id passwords, hashed session tokens with sliding expiry, `AuthRepository` (Prisma) behind an interface, routes for register/login/logout/me. Middleware: `requireAuth` (sets `req.auth`), `originCheck`, `rateLimit` (Redis fixed window). Test fakes in `src/testing/fakes.ts` (excluded from the build).
- Unit tests: config, health, and auth (password, session service, all routes incl. the `flows/auth.md` checklist). GitHub Actions CI (typecheck + test).

## Last session (17 Dec 2026)

- Implemented Step 2 per `plan/step-02-auth.md`, plus D-34 (extra per-IP rate limit, `trust proxy` = loopback). Logout always returns 204.
- PR #1 review: fixed six findings (dummy-hash caching, Redis hang, successful logins counted, reversible email hash, IPv6 rotation, unforwarded proxy requests). New required env var `RATE_LIMIT_SECRET`.
- `pnpm typecheck && pnpm test` pass (60 unit tests). Test files also typecheck cleanly, though `tsconfig.json` excludes them from `pnpm typecheck`.
- Node 22 lives in `~/.local/node` (not on the default PATH); Docker is still not installed, so the API hasn't been started against a real DB/Redis.
- First `db:deploy` on the Mac is still unverified (hand-written init migration); if Prisma reports drift, reconcile with `prisma migrate diff` without dropping the HNSW index.

## Blockers / watch items

- **Docker isn't installed on this Mac**, and Step 3's integration tests need Postgres + Redis.
- `db:generate` needs `DATABASE_URL` set (Prisma config reads it) even though it doesn't connect; create `apps/backend/.env` from `.env.example`.
- "Register creates exactly one workspace in one transaction" is only unit-tested against a fake; add an integration test in Step 3, along with one for the Redis rate limiter.
- Open decisions needed by Step 3–5: see `open-questions.md`.
