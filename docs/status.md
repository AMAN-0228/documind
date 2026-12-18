# Project status

**Read when:** always, at the start of every session. **Owns:** current progress and next action only.
**Last updated:** 18 Dec 2026

## Current stage

MVP implementation. Step 7 (frontend) done and checked in the browser (PR #8). Next: Step 8 (hardening), see `plan/step-08-hardening.md`.

## Steps

| Step | Scope | Status |
|---|---|---|
| 1 | Monorepo, Docker Compose, Prisma schema + init migration, Express skeleton, `/health`, worker entry, CI | Done |
| 2 | Auth: register (+ workspace), login, logout, me, sessions | Done |
| 3 | Upload: storage, validation, document + job creation, enqueue, list/get | Done (integration tests run in CI only) |
| 4 | Worker: extraction, chunking, Ollama embeddings, idempotent write, retries, sweeper | Done |
| 5 | Retrieval + chat: vector search, prompt, Gemini SSE streaming, citations, history | Done |
| 6 | Deletion: soft delete, job cancellation, cleanup/purge | Done |
| 7 | Frontend: auth pages, documents page, chat with citations | Done |
| 8 | Hardening: integration tests, README, MVP acceptance flow end to end | Not started |

## What exists in code

- `apps/backend`: config validation (`src/config/env.ts`), logger, Prisma client factory, Redis factory, `AppError` + error handler, `GET /health` (DB + Redis with timeouts), queue definition.
- Schema: all MVP tables + `sessions`; migration `20261217000000_init` (pgvector extension, HNSW index, check constraints).
- Auth (`src/modules/auth/`): argon2id passwords, hashed session tokens with sliding expiry, `AuthRepository` (Prisma) behind an interface, routes for register/login/logout/me. Middleware: `requireAuth` (sets `req.auth`), `originCheck`, `rateLimit` (Redis fixed window). Test fakes in `src/testing/fakes.ts` (excluded from the build).
- Documents (`src/modules/documents/`, `src/modules/storage/`, `src/queue/enqueue.ts`): `POST/GET /documents`, `GET /documents/:id`; file validation; `LocalStorage` under `STORAGE_DIR`; limit re-checked under a workspace lock; enqueue with `jobId = processing_jobs.id` on a fail-fast connection. All routers after `app.use(authenticated)` require a session (D-35).
- Processing (`src/modules/processing/`, `src/modules/embeddings/`, `src/worker.ts`): PDF/DOCX/TXT extraction with limits (D-40), normalize, chunker (D-37, D-38), Ollama provider (embeddinggemma prompts, batches of 32, 768-d check), job handler with permanent/transient failures, idempotent raw-SQL chunk write (D-28), sweeper (D-39). Gemini embeddings not implemented (worker refuses to start with it).
- Chat (`src/modules/retrieval/`, `src/modules/chat/`): `/conversations` CRUD and `POST /conversations/:id/messages` (SSE); question embedding + raw-SQL vector search with HNSW iterative scan; prompt with escaped source blocks; Gemini streaming provider (`@google/genai`, abort on disconnect, no SDK retries); citation validation and snapshots; FAILED answers on any error or disconnect; 10 questions per user per minute.
- Deletion: `DELETE /documents/:id` (soft delete, queued jobs removed best effort); the sweeper purges file then row on its next run (D-43). No trash.
- Web (`apps/web`): custom Next.js server proxying `/api/*` with an overwritten `X-Forwarded-For` (D-44); `/login`, `/register`, `/documents` (upload, polling status list, delete), `/chat/[[...id]]` (conversation list, streamed answers, citation chips with excerpts, "Document deleted"). `pnpm dev:web` on port 3000.
- Tests: backend 272 unit, 39 integration; web 59 (proxy against real sockets, SSE reader, components with Testing Library). CI also builds the web app.
- Backend integration tests (`*.int.test.ts`, `pnpm test:int`) cover the auth repository, Redis rate limiter, upload flow, processing (chunk write, idempotency, delete or purge during processing, sweeper), deletion (scoping, retrieval, purge, citation snapshots kept) and chat (retrieval isolation, HNSW with other workspaces' chunks closer, conversations repository). CI runs typecheck, unit and integration tests with Postgres + Redis containers.

## Last session (18 Dec 2026)

- Step 6 merged (PR #7) after fixing its 6 review findings; working in a loop now: build → review → fix → merge → next step.
- Step 7 built per `plan/step-07-frontend.md`. Measured that `next.config` rewrites forward a client-sent `X-Forwarded-For` unchanged, so `/api/*` goes through a custom server with its own proxy instead (D-44).
- Browser check (made-up sample document): register → upload → Ready → question → streamed answer citing S1 with its excerpt → reload reopens the chat → after deleting the document the chip shows "Document deleted". A spoofed `X-Forwarded-For: 6.6.6.6` reached the API as the real address.
- Bug found in that check and fixed with a test: the first question's stream was aborted by the URL change that follows creating the conversation.
- PR #8 self-review, 5 findings fixed: the proxy could be steered to another host with `/api//host/...` (cookies included), now the target is always the API origin plus the path; https API support; conversation picker on small screens; document list refreshed per conversation; upload pass-through test.
- `next dev` writes `apps/web/AGENTS.md`; it is git-ignored (project rules live in CLAUDE.md).

## Blockers / watch items

- Local setup: OrbStack runs Postgres + Redis (`docker compose up -d`); Ollama 0.40.23 runs natively (GPU) with `embeddinggemma`; `ollama` CLI linked in `~/.local/bin`.
- Node 22 lives in `~/.local/node` (on PATH via `~/.zshrc`). `apps/backend/.env` exists locally (git-ignored, own rate-limit secret).
