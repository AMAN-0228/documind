# Project status

**Read when:** always, at the start of every session. **Owns:** current progress and next action only.
**Last updated:** 18 Dec 2026

## Current stage

MVP implementation. Step 4 code done (PR open); **its acceptance checks with real Ollama are still pending** (no Docker or Ollama on this Mac). Next: run those checks, then Step 5 (retrieval + chat), see `plan/step-05-rag-chat.md`.

## Steps

| Step | Scope | Status |
|---|---|---|
| 1 | Monorepo, Docker Compose, Prisma schema + init migration, Express skeleton, `/health`, worker entry, CI | Done |
| 2 | Auth: register (+ workspace), login, logout, me, sessions | Done |
| 3 | Upload: storage, validation, document + job creation, enqueue, list/get | Done (integration tests run in CI only) |
| 4 | Worker: extraction, chunking, Ollama embeddings, idempotent write, retries, sweeper | Code done; manual acceptance pending |
| 5 | Retrieval + chat: vector search, prompt, Gemini SSE streaming, citations, history | Not started |
| 6 | Deletion: soft delete, job cancellation, cleanup/purge | Not started |
| 7 | Frontend: auth pages, documents page, chat with citations | Not started |
| 8 | Hardening: integration tests, README, MVP acceptance flow end to end | Not started |

## What exists in code

- `apps/backend`: config validation (`src/config/env.ts`), logger, Prisma client factory, Redis factory, `AppError` + error handler, `GET /health` (DB + Redis with timeouts), queue definition.
- Schema: all MVP tables + `sessions`; migration `20261217000000_init` (pgvector extension, HNSW index, check constraints).
- Auth (`src/modules/auth/`): argon2id passwords, hashed session tokens with sliding expiry, `AuthRepository` (Prisma) behind an interface, routes for register/login/logout/me. Middleware: `requireAuth` (sets `req.auth`), `originCheck`, `rateLimit` (Redis fixed window). Test fakes in `src/testing/fakes.ts` (excluded from the build).
- Documents (`src/modules/documents/`, `src/modules/storage/`, `src/queue/enqueue.ts`): `POST/GET /documents`, `GET /documents/:id`; file validation; `LocalStorage` under `STORAGE_DIR`; limit re-checked under a workspace lock; enqueue with `jobId = processing_jobs.id` on a fail-fast connection. All routers after `app.use(authenticated)` require a session (D-35).
- Processing (`src/modules/processing/`, `src/modules/embeddings/`, `src/worker.ts`): PDF/DOCX/TXT extraction with limits (D-40), normalize, chunker (D-37, D-38), Ollama provider (embeddinggemma prompts, batches of 32, 768-d check), job handler with permanent/transient failures, idempotent raw-SQL chunk write (D-28), sweeper (D-39). Gemini embeddings not implemented (worker refuses to start with it).
- Tests: 182 unit tests; integration tests (`*.int.test.ts`, `pnpm test:int`) for the auth repository, Redis rate limiter, upload flow and processing (chunk write, idempotency, delete during processing, sweeper). CI runs typecheck, unit and integration tests with Postgres + Redis containers.

## Last session (18 Dec 2026)

- Implemented Step 4 per `plan/step-04-processing.md`; Q2 and Q6 settled as D-37 and D-38. Also `TRUST_PROXY` (PR #4, D-34).
- Beyond the plan: sweeper replaces finished/lost jobs with a new job row, max 3 per document (D-39); processing limits incl. DOCX zip check before unpacking (D-40); Ollama `truncate: false`; test documents generated in code.
- Not run yet: the plan's acceptance checks (real PDF through Ollama, killing Redis/Ollama mid-run). Integration tests run in CI only.

## Blockers / watch items

- **Docker isn't installed on this Mac**, so `pnpm test:int` and the API itself have only run in CI. Install Docker Desktop or OrbStack, then `docker compose up -d && pnpm test:int`.
- Node 22 lives in `~/.local/node` (on PATH via `~/.zshrc`). `db:generate` needs `DATABASE_URL` set; create `apps/backend/.env` from `.env.example`.
- **Ollama isn't installed either.** For Step 4's acceptance: install Ollama, `ollama pull embeddinggemma`, run `pnpm dev:api` and `pnpm dev:worker`, upload a PDF, then kill and restore Redis/Ollama mid-run.
