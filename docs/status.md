# Project status

**Read when:** always, at the start of every session. **Owns:** current progress and next action only.
**Last updated:** 18 Dec 2026

## Current stage

MVP implementation. Step 6 (deletion) done and checked live (PR #7 open). Next: Step 7 (frontend), see `plan/step-07-frontend.md`.

## Steps

| Step | Scope | Status |
|---|---|---|
| 1 | Monorepo, Docker Compose, Prisma schema + init migration, Express skeleton, `/health`, worker entry, CI | Done |
| 2 | Auth: register (+ workspace), login, logout, me, sessions | Done |
| 3 | Upload: storage, validation, document + job creation, enqueue, list/get | Done (integration tests run in CI only) |
| 4 | Worker: extraction, chunking, Ollama embeddings, idempotent write, retries, sweeper | Done |
| 5 | Retrieval + chat: vector search, prompt, Gemini SSE streaming, citations, history | Done |
| 6 | Deletion: soft delete, job cancellation, cleanup/purge | Done |
| 7 | Frontend: auth pages, documents page, chat with citations | Not started |
| 8 | Hardening: integration tests, README, MVP acceptance flow end to end | Not started |

## What exists in code

- `apps/backend`: config validation (`src/config/env.ts`), logger, Prisma client factory, Redis factory, `AppError` + error handler, `GET /health` (DB + Redis with timeouts), queue definition.
- Schema: all MVP tables + `sessions`; migration `20261217000000_init` (pgvector extension, HNSW index, check constraints).
- Auth (`src/modules/auth/`): argon2id passwords, hashed session tokens with sliding expiry, `AuthRepository` (Prisma) behind an interface, routes for register/login/logout/me. Middleware: `requireAuth` (sets `req.auth`), `originCheck`, `rateLimit` (Redis fixed window). Test fakes in `src/testing/fakes.ts` (excluded from the build).
- Documents (`src/modules/documents/`, `src/modules/storage/`, `src/queue/enqueue.ts`): `POST/GET /documents`, `GET /documents/:id`; file validation; `LocalStorage` under `STORAGE_DIR`; limit re-checked under a workspace lock; enqueue with `jobId = processing_jobs.id` on a fail-fast connection. All routers after `app.use(authenticated)` require a session (D-35).
- Processing (`src/modules/processing/`, `src/modules/embeddings/`, `src/worker.ts`): PDF/DOCX/TXT extraction with limits (D-40), normalize, chunker (D-37, D-38), Ollama provider (embeddinggemma prompts, batches of 32, 768-d check), job handler with permanent/transient failures, idempotent raw-SQL chunk write (D-28), sweeper (D-39). Gemini embeddings not implemented (worker refuses to start with it).
- Chat (`src/modules/retrieval/`, `src/modules/chat/`): `/conversations` CRUD and `POST /conversations/:id/messages` (SSE); question embedding + raw-SQL vector search with HNSW iterative scan; prompt with escaped source blocks; Gemini streaming provider (`@google/genai`, abort on disconnect, no SDK retries); citation validation and snapshots; FAILED answers on any error or disconnect; 10 questions per user per minute.
- Deletion: `DELETE /documents/:id` (soft delete, queued jobs removed best effort); the sweeper purges file then row on its next run (D-43). No trash.
- Tests: 272 unit tests; 39 integration tests (`*.int.test.ts`, `pnpm test:int`) for the auth repository, Redis rate limiter, upload flow, processing (chunk write, idempotency, delete or purge during processing, sweeper), deletion (scoping, retrieval, purge, citation snapshots kept) and chat (retrieval isolation, HNSW with other workspaces' chunks closer, conversations repository). CI runs typecheck, unit and integration tests with Postgres + Redis containers.

## Last session (18 Dec 2026)

- Step 5 merged (PR #6) after fixing all 9 review findings.
- Step 6 implemented per `plan/step-06-deletion.md`. Q5 resolved as D-43 after discussion: full purge (D-19) on the sweeper's next run, no trash. Rejected: keeping deleted documents forever (full text stays in chunks, every query must skip them) and a 30-day trash (too long, no restore feature).
- Purge lives in the sweeper (no separate cleanup job): file first, then row; a file error keeps the row for the next run. `LocalStorage.delete` now also removes the empty document folder.
- PR #7 self-review, 6 findings fixed: purge pages past documents that keep failing; `(deleted_at)` index (generated migration tried to drop the HNSW index; line removed); worker ends quietly when a purged file is missing mid-job; fake returns running jobs; two test gaps.
- Live check: upload → question cited the document → `DELETE` 202 → 404 and the next question no longer found it; the next sweeper run removed the row, file and folder.

## Blockers / watch items

- Local setup: OrbStack runs Postgres + Redis (`docker compose up -d`); Ollama 0.40.23 runs natively (GPU) with `embeddinggemma`; `ollama` CLI linked in `~/.local/bin`.
- Node 22 lives in `~/.local/node` (on PATH via `~/.zshrc`). `apps/backend/.env` exists locally (git-ignored, own rate-limit secret).
