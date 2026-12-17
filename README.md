# DocuMind

Upload documents, ask questions in a chat, and get answers grounded in your documents with page-level citations.

> Status: MVP implementation, Step 1 of 8 (scaffold + database schema). See `docs/PROJECT_CONTEXT.md`. It is the project's source of truth for scope, architecture and decisions.

## Stack

Next.js · Express + TypeScript · PostgreSQL + pgvector · Prisma · Redis + BullMQ · Ollama (embeddinggemma, dev) · Gemini (generation)

## Local setup (macOS)

Prerequisites: Node 22+, pnpm 10, Docker Desktop, and [Ollama](https://ollama.com).

```bash
# 1. Infrastructure
docker compose up -d                 # PostgreSQL 16 + pgvector, Redis 7
ollama pull embeddinggemma           # used from Step 4 onward

# 2. Dependencies and config
pnpm install
cp apps/backend/.env.example apps/backend/.env
pnpm --filter @documind/backend db:generate   # generates the Prisma client

# 3. Database
pnpm --filter @documind/backend db:deploy     # applies prisma/migrations

# 4. Run (two terminals)
pnpm dev:api        # http://localhost:4000/health
pnpm dev:worker
```

Checks: `pnpm typecheck` and `pnpm test`.

When you change `schema.prisma`, use `pnpm db:migrate` (runs `prisma migrate dev`). If a generated migration tries to drop `document_chunks_embedding_hnsw_idx`, delete that line before applying it.

## Repository layout

```text
apps/backend/        Express API + BullMQ worker (one codebase, two entrypoints)
  prisma/            schema.prisma + migrations (pgvector parts hand-written)
  src/config/        validated environment
  src/http/          app, middleware, routes
  src/queue/         queue definitions
  src/server.ts      API entrypoint
  src/worker.ts      worker entrypoint
apps/web/            Next.js frontend (Step 7)
docs/                PROJECT_CONTEXT.md
samples/             public sample documents only
```
