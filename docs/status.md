# Project status

**Read when:** always, at the start of every session. **Owns:** current progress and next action only.
**Last updated:** 18 Dec 2026

## Current stage

MVP implementation. Step 5 (retrieval + chat) done and checked live with Gemini (PR open). Next: Step 6 (deletion), see `plan/step-06-deletion.md`.

## Steps

| Step | Scope | Status |
|---|---|---|
| 1 | Monorepo, Docker Compose, Prisma schema + init migration, Express skeleton, `/health`, worker entry, CI | Done |
| 2 | Auth: register (+ workspace), login, logout, me, sessions | Done |
| 3 | Upload: storage, validation, document + job creation, enqueue, list/get | Done (integration tests run in CI only) |
| 4 | Worker: extraction, chunking, Ollama embeddings, idempotent write, retries, sweeper | Done |
| 5 | Retrieval + chat: vector search, prompt, Gemini SSE streaming, citations, history | Done |
| 6 | Deletion: soft delete, job cancellation, cleanup/purge | Not started |
| 7 | Frontend: auth pages, documents page, chat with citations | Not started |
| 8 | Hardening: integration tests, README, MVP acceptance flow end to end | Not started |

## What exists in code

- `apps/backend`: config validation (`src/config/env.ts`), logger, Prisma client factory, Redis factory, `AppError` + error handler, `GET /health` (DB + Redis with timeouts), queue definition.
- Schema: all MVP tables + `sessions`; migration `20261217000000_init` (pgvector extension, HNSW index, check constraints).
- Auth (`src/modules/auth/`): argon2id passwords, hashed session tokens with sliding expiry, `AuthRepository` (Prisma) behind an interface, routes for register/login/logout/me. Middleware: `requireAuth` (sets `req.auth`), `originCheck`, `rateLimit` (Redis fixed window). Test fakes in `src/testing/fakes.ts` (excluded from the build).
- Documents (`src/modules/documents/`, `src/modules/storage/`, `src/queue/enqueue.ts`): `POST/GET /documents`, `GET /documents/:id`; file validation; `LocalStorage` under `STORAGE_DIR`; limit re-checked under a workspace lock; enqueue with `jobId = processing_jobs.id` on a fail-fast connection. All routers after `app.use(authenticated)` require a session (D-35).
- Processing (`src/modules/processing/`, `src/modules/embeddings/`, `src/worker.ts`): PDF/DOCX/TXT extraction with limits (D-40), normalize, chunker (D-37, D-38), Ollama provider (embeddinggemma prompts, batches of 32, 768-d check), job handler with permanent/transient failures, idempotent raw-SQL chunk write (D-28), sweeper (D-39). Gemini embeddings not implemented (worker refuses to start with it).
- Chat (`src/modules/retrieval/`, `src/modules/chat/`): `/conversations` CRUD and `POST /conversations/:id/messages` (SSE); question embedding + raw-SQL vector search with HNSW iterative scan; prompt with escaped source blocks; Gemini streaming provider (`@google/genai`, abort on disconnect, no SDK retries); citation validation and snapshots; FAILED answers on any error or disconnect; 10 questions per user per minute.
- Tests: 255 unit tests; 32 integration tests (`*.int.test.ts`, `pnpm test:int`) for the auth repository, Redis rate limiter, upload flow, processing (chunk write, idempotency, delete during processing, sweeper) and chat (retrieval isolation, HNSW with other workspaces' chunks closer, conversations repository). CI runs typecheck, unit and integration tests with Postgres + Redis containers.

## Last session (18 Dec 2026)

- Step 4 merged (PR #5) after fixing all 7 review findings; language scope recorded as D-41.
- Step 5 implemented per `plan/step-05-rag-chat.md`. Q1 resolved as D-42: `gemini-3.8-flash` via `GEMINI_MODEL`, no SDK retries, 429/503 → `LLM_BUSY`, 10 questions per user per minute, free-tier data terms (public sample documents only; hosted demo note added to Q4).
- Found: pgvector 1.0 already defaults `hnsw.iterative_scan` to `strict_order`; retrieval sets it explicitly anyway, and an integration test shows the index returns 0 of 6 chunks without it when other workspaces' chunks are closer.
- Live check with real Gemini (made-up sample document): upload → COMPLETED → streamed answer citing the right chunk; out-of-scope question → "couldn't find" with no citations; history reloads; failures saved as FAILED. `gemini-3.8-flash` (code default, D-42) took 74–112 s or timed out on the free tier (503/504 from Google); `gemini-3.5-flash-lite` answered in ~2 s with correct citations, so it is now the default (D-42 amended); compare answer quality in Phase 2.
- The API now refuses to start without `GEMINI_API_KEY`.
- PR #6 self-review, 9 findings fixed: history leaves out failed exchanges (an unanswered question was merged into the next prompt); default model now `gemini-3.5-flash-lite` (D-42 amended); complete answers saved even after a late disconnect; questions validated before rate limiting and 404s refunded; chat fails open when Redis is down; citation ranges and leading zeros; deleting a conversation mid-answer ends quietly; titles limited to 80; `.env.example` comment.

## Blockers / watch items

- Local setup: OrbStack runs Postgres + Redis (`docker compose up -d`); Ollama 0.40.23 runs natively (GPU) with `embeddinggemma`; `ollama` CLI linked in `~/.local/bin`.
- Node 22 lives in `~/.local/node` (on PATH via `~/.zshrc`). `apps/backend/.env` exists locally (git-ignored, own rate-limit secret).
