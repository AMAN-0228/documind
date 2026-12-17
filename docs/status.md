# Project status

**Read when:** always, at the start of every session. **Owns:** current progress and next action only.
**Last updated:** 17 Dec 2026

## Current stage

MVP implementation. Step 1 done; **next: Step 2 (auth)**, see `plan/step-02-auth.md`.

## Steps

| Step | Scope | Status |
|---|---|---|
| 1 | Monorepo, Docker Compose, Prisma schema + init migration, Express skeleton, `/health`, worker entry, CI | Done |
| 2 | Auth: register (+ workspace), login, logout, me, sessions | Not started |
| 3 | Upload: storage, validation, document + job creation, enqueue, list/get | Not started |
| 4 | Worker: extraction, chunking, Ollama embeddings, idempotent write, retries, sweeper | Not started |
| 5 | Retrieval + chat: vector search, prompt, Gemini SSE streaming, citations, history | Not started |
| 6 | Deletion: soft delete, job cancellation, cleanup/purge | Not started |
| 7 | Frontend: auth pages, documents page, chat with citations | Not started |
| 8 | Hardening: integration tests, README, MVP acceptance flow end to end | Not started |

## What exists in code

- `apps/backend`: config validation (`src/config/env.ts`), logger, Prisma client factory, Redis factory, `AppError` + error handler, `GET /health` (DB + Redis with timeouts), queue definition, worker stub that fails jobs with "not implemented".
- Schema: all MVP tables + `sessions`; migration `20261217000000_init` (pgvector extension, HNSW index, check constraints).
- 9 unit tests; GitHub Actions CI (typecheck + test).

## Last session (17 Dec 2026)

- Scaffolded Step 1 and split the project docs into the current structure (D-33).
- The init migration was hand-written in Prisma's format because the build environment couldn't download Prisma's migration engine. **First `db:deploy` on the Mac is unverified;** if Prisma reports drift, run `prisma migrate diff` and reconcile without dropping the HNSW index.

## Blockers / watch items

- None blocking Step 2.
- Open decisions needed by Step 3–5: see `open-questions.md`.
