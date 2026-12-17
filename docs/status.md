# Project status

**Read when:** always, at the start of every session. **Owns:** current progress and next action only.
**Last updated:** 17 Dec 2026

## Current stage

MVP implementation. Step 3 code done (PR open); **integration tests have only run in CI** (no Docker locally). Next: Step 4 (worker), see `plan/step-04-processing.md`.

## Steps

| Step | Scope | Status |
|---|---|---|
| 1 | Monorepo, Docker Compose, Prisma schema + init migration, Express skeleton, `/health`, worker entry, CI | Done |
| 2 | Auth: register (+ workspace), login, logout, me, sessions | Done |
| 3 | Upload: storage, validation, document + job creation, enqueue, list/get | Done (integration tests run in CI only) |
| 4 | Worker: extraction, chunking, Ollama embeddings, idempotent write, retries, sweeper | Not started |
| 5 | Retrieval + chat: vector search, prompt, Gemini SSE streaming, citations, history | Not started |
| 6 | Deletion: soft delete, job cancellation, cleanup/purge | Not started |
| 7 | Frontend: auth pages, documents page, chat with citations | Not started |
| 8 | Hardening: integration tests, README, MVP acceptance flow end to end | Not started |

## What exists in code

- `apps/backend`: config validation (`src/config/env.ts`), logger, Prisma client factory, Redis factory, `AppError` + error handler, `GET /health` (DB + Redis with timeouts), queue definition, worker stub that fails jobs with "not implemented".
- Schema: all MVP tables + `sessions`; migration `20261217000000_init` (pgvector extension, HNSW index, check constraints).
- Auth (`src/modules/auth/`): argon2id passwords, hashed session tokens with sliding expiry, `AuthRepository` (Prisma) behind an interface, routes for register/login/logout/me. Middleware: `requireAuth` (sets `req.auth`), `originCheck`, `rateLimit` (Redis fixed window). Test fakes in `src/testing/fakes.ts` (excluded from the build).
- Documents (`src/modules/documents/`, `src/modules/storage/`, `src/queue/enqueue.ts`): `POST/GET /documents`, `GET /documents/:id`; file validation; `LocalStorage` under `STORAGE_DIR`; limit re-checked under a workspace lock; enqueue with `jobId = processing_jobs.id` on a fail-fast connection. All routers after `app.use(authenticated)` require a session (D-35).
- Tests: 105 unit tests; integration tests (`*.int.test.ts`, `pnpm test:int`) for the auth repository, Redis rate limiter and upload flow. CI runs typecheck, unit and integration tests with Postgres + Redis containers.

## Last session (17 Dec 2026)

- Implemented Step 3 per `plan/step-03-upload.md`; Q3 settled as D-36 (20 MB, 50 non-deleted documents). Added deny-by-default auth (D-35).
- Beyond the plan: workspace row lock for the limit; fail-fast queue connection with a timeout; DOCX must list `word/document.xml`; 413 `FILE_TOO_LARGE`; UTF-8 file names; `processingError` in document responses.
- Integration setup also covers Step 2's gaps (register transaction, Redis limiter, refund script) and is the first check that the init migration applies.
- 18 Dec: `trust proxy` now comes from `TRUST_PROXY` (default loopback; `true` refused); the missing-`X-Forwarded-For` warning covers any trusted proxy (D-34).

## Blockers / watch items

- **Docker isn't installed on this Mac**, so `pnpm test:int` and the API itself have only run in CI. Install Docker Desktop or OrbStack, then `docker compose up -d && pnpm test:int`.
- Node 22 lives in `~/.local/node` (on PATH via `~/.zshrc`). `db:generate` needs `DATABASE_URL` set; create `apps/backend/.env` from `.env.example`.
- Step 4 must guard against DOCX zip bombs and oversized extracted text (noted in its plan).
