# Project status

**Read when:** always, at the start of every session. **Owns:** current progress and next action only.
**Last updated:** 18 Dec 2026

## Current stage

MVP implementation. Step 4 done and checked end to end with real Postgres, Redis and Ollama (PR #5 open). Next: Step 5 (retrieval + chat), see `plan/step-05-rag-chat.md`.

## Steps

| Step | Scope | Status |
|---|---|---|
| 1 | Monorepo, Docker Compose, Prisma schema + init migration, Express skeleton, `/health`, worker entry, CI | Done |
| 2 | Auth: register (+ workspace), login, logout, me, sessions | Done |
| 3 | Upload: storage, validation, document + job creation, enqueue, list/get | Done (integration tests run in CI only) |
| 4 | Worker: extraction, chunking, Ollama embeddings, idempotent write, retries, sweeper | Done |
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
- Tests: 185 unit tests; integration tests (`*.int.test.ts`, `pnpm test:int`) for the auth repository, Redis rate limiter, upload flow and processing (chunk write, idempotency, delete during processing, sweeper). CI runs typecheck, unit and integration tests with Postgres + Redis containers.

## Last session (18 Dec 2026)

- Implemented Step 4 per `plan/step-04-processing.md`; Q2 and Q6 settled as D-37 and D-38. Also `TRUST_PROXY` (PR #4, D-34).
- Beyond the plan: sweeper replaces finished/lost jobs with a new job row, max 3 per document (D-39); processing limits incl. DOCX zip check before unpacking (D-40); Ollama `truncate: false`; test documents generated in code.
- Acceptance checks run locally: 132- and 310-page PDFs reach COMPLETED (670 chunks in ~15 s); Ollama killed mid-run → retried and completed; Redis killed for 40 s → job stalled, re-run skipped by the idempotency check, upload during the outage returned 201 and the sweeper enqueued it; SIGTERM mid-job → job finished, exit 0.
- Fixed from those checks: empty `err: ""` and raw error dumps in logs (`describeError`, queue `error` listeners); shutdown ran twice under `tsx watch`; API shutdown now waits for in-flight requests.
- Seen for later: search on a multilingual PDF returned other-language sections first (accepted under D-41: English tested, other languages best-effort); some PDFs have broken ligature mappings (`flows/upload-processing.md`).
- PR #5 review, all 7 findings fixed: `markFailed` no longer touches a finished job/document; one lock order (document → job); sweeper pages through all candidates; pdf.js CMaps (CJK text was empty); unreadable PDF pages skipped, never retried; script-aware token estimate + Ollama `truncate: true` (D-38 amended); DOCX real unpacked size capped before mammoth (a 299 KB file unpacked 300 MB before). Language scope recorded as D-41. Residual risk: PDF stream bombs (`conventions/security.md`).

## Blockers / watch items

- Local setup: OrbStack runs Postgres + Redis (`docker compose up -d`); Ollama 0.40.23 runs natively (GPU) with `embeddinggemma`; `ollama` CLI linked in `~/.local/bin`.
- Node 22 lives in `~/.local/node` (on PATH via `~/.zshrc`). `apps/backend/.env` exists locally (git-ignored, own rate-limit secret).
