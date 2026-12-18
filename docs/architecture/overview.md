# Architecture overview

**Read when:** adding a module, choosing where code goes, or changing infrastructure. **Owns:** stack, process layout, repo/module layout, provider interfaces.

## Stack

| Area | Choice |
|---|---|
| Frontend | Next.js (App Router), React, TypeScript, Tailwind; a custom server proxies `/api/*` to Express (D-25, D-44) |
| API | Express 5, TypeScript (ESM), zod validation, pino logging, helmet |
| Database | PostgreSQL 16 + pgvector; Prisma 7 (driver adapter `@prisma/adapter-pg`); raw SQL for vectors |
| Queue | Redis 7 + BullMQ |
| Worker | Separate Node process, same codebase (`src/worker.ts`) |
| Storage | Local filesystem behind `StorageProvider` |
| Embeddings | Ollama `embeddinggemma` 768-dim (dev); `gemini-embedding-001` @768 (demo) (D-22) |
| LLM | Gemini (model: open question Q1) |
| Streaming | Server-Sent Events |
| Tests / CI | Vitest, supertest; GitHub Actions |
| Tooling | pnpm workspaces, Node 22+, Docker Compose (Postgres, Redis). Ollama runs natively on the Mac. |

## Processes

```text
 Browser ──► Next.js (web, proxies /api/*) ──► Express API ──┬─► PostgreSQL + pgvector
                                                             ├─► Redis/BullMQ (enqueue)
                                                             ├─► Local storage (save upload)
                                                             ├─► Embedding provider (embed question)
                                                             └─► Gemini (generate answer, SSE)

 Worker process ◄── Redis/BullMQ (jobs)
   ├─► Local storage (read file)
   ├─► Embedding provider (embed chunks)
   ├─► PostgreSQL (chunks, statuses)
   └─ sweeper (interval): re-enqueue stale QUEUED jobs; purge soft-deleted documents
```

- Only the API calls the LLM. The worker never generates answers in MVP.
- Both API and worker embed text and must use the same model.

## Repository layout

```text
apps/backend/
  prisma/schema.prisma, prisma/migrations/   schema is authoritative
  src/config/        env validation (getEnv)
  src/lib/           infrastructure clients: prisma, redis, logger, errors
  src/http/          app.ts (createApp), middleware/, routes/ (thin routers)
  src/modules/       domain modules, added per step (see below)
  src/queue/         queue names, job payload types
  src/server.ts      API entrypoint
  src/worker.ts      worker entrypoint
apps/web/            Next.js app: server.ts (custom server + /api proxy), app/ (routes), components/, lib/ (API client, SSE reader)
docs/                these docs
samples/             public sample documents only
```

## Backend modules (planned; create when the step needs them)

| Module | Step | Contains |
|---|---|---|
| `modules/auth` | 2 | password hashing, session service, `requireAuth`, routes |
| `modules/documents` | 3, 6 | upload validation, document service, list/get/delete routes |
| `modules/storage` | 3 | `StorageProvider` interface + `LocalStorageProvider` |
| `modules/processing` | 4 | extractors, chunker, pipeline, sweeper |
| `modules/embeddings` | 4 | `EmbeddingProvider` interface + Ollama (Gemini later) |
| `modules/retrieval` | 5 | raw-SQL vector search |
| `modules/chat` | 5 | conversations, prompt builder, LLM provider, SSE, citation validation |

## Provider interfaces (keep them small)

```ts
interface StorageProvider { put(key: string, data: Buffer): Promise<void>; get(key: string): Promise<Buffer>; delete(key: string): Promise<void>; }
interface EmbeddingProvider { readonly model: string; readonly dimensions: number;
  embedDocuments(texts: string[]): Promise<number[][]>; embedQuery(text: string): Promise<number[]>; }
interface LlmProvider { streamAnswer(input: { system: string; messages: ChatTurn[] }, signal: AbortSignal): AsyncIterable<string>; }
```

One implementation each in MVP. No fallback chains (scope rule).
