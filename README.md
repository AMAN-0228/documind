# DocuMind

Upload documents, ask questions in a chat, and get answers grounded in your documents with page-level citations.

> Status: MVP in progress. See [`docs/status.md`](docs/status.md). Design docs are indexed in [`docs/README.md`](docs/README.md); [`CLAUDE.md`](CLAUDE.md) explains how AI assistants should use them.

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

# 4. Run (three terminals)
pnpm dev:api        # http://localhost:4000/health
pnpm dev:worker
pnpm dev:web        # http://localhost:3000 (proxies /api/* to the API)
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
docs/                design docs, split by topic (index: docs/README.md)
.claude/commands/    Claude Code slash commands: /start-step, /wrap-up, /debug
samples/             public sample documents only
```
