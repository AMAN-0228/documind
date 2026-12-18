# Project status

**Read when:** always, at the start of every session. **Owns:** current progress and next action only.
**Last updated:** 18 Dec 2026

## Current stage

MVP complete: all eight steps done, and the acceptance flow passed on a fresh clone following only the README (18 Dec 2026). Next: Phase 2 (`product/roadmap.md`), starting with the evaluation set.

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
| 8 | Hardening: integration tests, README, MVP acceptance flow end to end | Done |

## What exists in code

- `apps/backend`: config validation (`src/config/env.ts`), logger, Prisma client factory, Redis factory, `AppError` + error handler, `GET /health` (DB + Redis with timeouts), queue definition.
- Schema: all MVP tables + `sessions`; migration `20261217000000_init` (pgvector extension, HNSW index, check constraints).
- Auth (`src/modules/auth/`): argon2id passwords, hashed session tokens with sliding expiry, `AuthRepository` (Prisma) behind an interface, routes for register/login/logout/me. Middleware: `requireAuth` (sets `req.auth`), `originCheck`, `rateLimit` (Redis fixed window). Test fakes in `src/testing/fakes.ts` (excluded from the build).
- Documents (`src/modules/documents/`, `src/modules/storage/`, `src/queue/enqueue.ts`): `POST/GET /documents`, `GET /documents/:id`; file validation; `LocalStorage` under `STORAGE_DIR`; limit re-checked under a workspace lock; enqueue with `jobId = processing_jobs.id` on a fail-fast connection. All routers after `app.use(authenticated)` require a session (D-35).
- Processing (`src/modules/processing/`, `src/modules/embeddings/`, `src/worker.ts`): PDF/DOCX/TXT extraction with limits (D-40), normalize, chunker (D-37, D-38), Ollama provider (embeddinggemma prompts, batches of 32, 768-d check), job handler with permanent/transient failures, idempotent raw-SQL chunk write (D-28), sweeper (D-39). Gemini embeddings not implemented (worker refuses to start with it).
- Chat (`src/modules/retrieval/`, `src/modules/chat/`): `/conversations` CRUD and `POST /conversations/:id/messages` (SSE); question embedding + raw-SQL vector search with HNSW iterative scan; prompt with escaped source blocks; Gemini streaming provider (`@google/genai`, abort on disconnect, no SDK retries); citation validation and snapshots; FAILED answers on any error or disconnect; 10 questions per user per minute.
- Deletion: `DELETE /documents/:id` (soft delete, queued jobs removed best effort); the sweeper purges file then row on its next run (D-43). No trash.
- Web (`apps/web`): custom Next.js server proxying `/api/*` with an overwritten `X-Forwarded-For` (D-44); `/login`, `/register`, `/documents` (upload, polling status list, delete), `/chat/[[...id]]` (conversation list, streamed answers, citation chips with excerpts, "Document deleted"). `pnpm dev:web` on port 3000.
- Web hardening: security headers on pages (no CSP yet); answers render light Markdown (lists, bold, `[S1]` badges) as React elements, never HTML.
- Samples: three fictional documents (PDF, DOCX, TXT) in `samples/` with known-answer questions in `samples/README.md` (seed for the Phase 2 evaluation set).
- Tests: backend 272 unit, 40 integration (including `src/acceptance.int.test.ts`, the whole MVP flow); web 65. CI also builds the web app.
- Backend integration tests (`*.int.test.ts`, `pnpm test:int`) cover the auth repository, Redis rate limiter, upload flow, processing (chunk write, idempotency, delete or purge during processing, sweeper), deletion (scoping, retrieval, purge, citation snapshots kept) and chat (retrieval isolation, HNSW with other workspaces' chunks closer, conversations repository). CI runs typecheck, unit and integration tests with Postgres + Redis containers.

## Last session (18 Dec 2026)

- Steps 6 and 7 merged (PRs #7 and #8) after fixing their review findings. Working in a loop: build → review → fix → merge → next step.
- Step 8:
  - acceptance integration test;
  - README rewrite: pitch, screenshots in `docs/images/`, mermaid architecture, decisions, known limitations;
  - fictional samples;
  - security checklist ticked against the code (`conventions/security.md`);
  - Node >= 22.18.
- Fresh-clone acceptance:
  - clone → `pnpm install` → `.env` from the example plus the Gemini key → generate → deploy on an empty database;
  - three terminals → register → upload the 3 samples (all Ready) → questions on each answered with correct S1 citations, and "couldn't find" for the CEO question;
  - reload reopens the chat;
  - delete the DOCX → chip "Document deleted" → the sweeper purged the row, file and folder.
- Found in that run: Enter is ignored while an answer streams, with no explanation. The hint line now says so (composer test).

## Blockers / watch items

- Local setup: OrbStack runs Postgres + Redis (`docker compose up -d`); Ollama 0.40.23 runs natively (GPU) with `embeddinggemma`; `ollama` CLI linked in `~/.local/bin`.
- Node 22 lives in `~/.local/node` (on PATH via `~/.zshrc`). `apps/backend/.env` exists locally (git-ignored, own rate-limit secret).
