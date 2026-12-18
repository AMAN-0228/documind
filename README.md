# DocuMind

Upload documents, ask questions in a chat, and get answers grounded in your documents, with citations to the source document and page.

![Chat: a streamed answer with an S1 citation and its excerpt](docs/images/chat.jpg)

DocuMind is a portfolio project about doing retrieval-augmented generation (RAG) carefully rather than adding features:
- **Answers cite their sources.** Every `[S1]` points to a stored excerpt with document and page numbers. Citations are checked on the server, so the model can't make up sources, and they survive the document being deleted.
- **Background processing that survives failure.** Uploads are queued (BullMQ). A worker extracts, chunks and embeds them, with retries and a sweeper for stuck or lost jobs.
- **Security from the start.**
  - Every query is scoped to the user's workspace.
  - Uploads are checked by extension, MIME type and file signature, and parsed defensively (page caps, a zip-bomb guard for DOCX).
  - Document text is treated as untrusted in prompts.
  - Login is rate-limited behind a proxy that can't be spoofed.

![Documents: live processing status](docs/images/documents.jpg)

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|pages, /api/*| W[Next.js + proxy<br/>apps/web]
  W -->|/api/* with real client IP| A[Express API<br/>apps/backend]
  A --> P[(PostgreSQL + pgvector)]
  A -->|enqueue| R[(Redis / BullMQ)]
  R --> K[Worker<br/>extract → chunk → embed]
  K --> P
  K --> F[(Local file storage)]
  A --> F
  A -->|question embedding| O[Ollama embeddinggemma]
  K -->|chunk embeddings| O
  A -->|streamed answer| G[Gemini]
```

- **Upload:** the API stores the file and queues a job. The worker extracts text per page, splits it into overlapping chunks and stores 768-dimension embeddings (HNSW index).
- **Ask:** the API embeds the question with the same model, runs vector search, and keeps the best chunks within a token budget. It streams Gemini's answer over SSE, then saves the answer with its validated citations.
- Design docs, one topic per file: [`docs/README.md`](docs/README.md). Request flows: [`docs/flows/`](docs/flows).

## Stack

Next.js 16 · Express 5 + TypeScript · PostgreSQL 16 + pgvector · Prisma 7 · Redis + BullMQ · Ollama (embeddinggemma) · Gemini (generation) · Vitest

## Local setup (macOS or Linux)

Prerequisites: Node 22.18+, pnpm 10, Docker (Docker Desktop or OrbStack), and [Ollama](https://ollama.com).

```bash
# 1. Infrastructure
docker compose up -d                 # PostgreSQL 16 + pgvector, Redis 7
ollama pull embeddinggemma           # embedding model (runs locally)

# 2. Dependencies and config
pnpm install
cp apps/backend/.env.example apps/backend/.env
# then set GEMINI_API_KEY in apps/backend/.env (free key: https://aistudio.google.com/apikey)
pnpm --filter @documind/backend db:generate   # generates the Prisma client

# 3. Database
pnpm --filter @documind/backend db:deploy     # applies prisma/migrations

# 4. Run (three terminals)
pnpm dev:api        # http://localhost:4000/health
pnpm dev:worker
pnpm dev:web        # http://localhost:3000 (proxies /api/* to the API)
```

Open http://localhost:3000, register, upload the files in [`samples/`](samples) and try the questions listed in [`samples/README.md`](samples/README.md).

Checks: `pnpm typecheck` and `pnpm test`. Integration tests (`pnpm --filter @documind/backend test:int`) need Docker running; they include the whole acceptance flow (`apps/backend/src/acceptance.int.test.ts`).

When you change `schema.prisma`, use `pnpm db:migrate` (runs `prisma migrate dev`). If a generated migration tries to drop `document_chunks_embedding_hnsw_idx`, delete that line before applying it.

## Design decisions and trade-offs

Every decision is recorded with its reason in [`docs/decisions.md`](docs/decisions.md). The main ones:

- **One Postgres for everything (pgvector), no separate vector database.** Fewer moving parts, and workspace scoping and deletion are plain SQL transactions.
- **The same embedding model for chunks and questions, fixed at 768 dimensions** (D-22). Changing models means re-embedding everything; a database never mixes models.
- **Soft delete, then purge by the sweeper.** Deleting is instant for the user. The file and chunks are removed on the next sweep (D-43), while past answers keep their quoted excerpts marked "Document deleted".
- **A custom Next.js server instead of rewrites for `/api/*`.** Rewrites forward a client-sent `X-Forwarded-For` unchanged, which would let anyone pick the IP their login attempts are rate-limited under (D-44).
- **Server-side session cookies** (httpOnly, SameSite=Lax, token hash in the database) instead of JWTs, so logging out ends the session on the server at once.
- **Free-tier Gemini, so only public or made-up documents** (D-42). That's why the samples are fictional.

## Known limitations

- **Built and tested for English** (D-41). Other languages are processed, but their quality is best-effort.
- **No OCR.** Scanned PDFs without a text layer end as FAILED with a clear reason.
- **pdf.js has no memory cap.** It unpacks compressed PDF streams without a size limit, so a crafted PDF can use a lot of worker memory. The fix, extraction in a child process with a memory limit, is post-MVP ([security checklist](docs/conventions/security.md)).
- **No Content-Security-Policy on pages yet.** Next.js needs per-request nonces for its inline scripts. The other security headers are set, and answers are rendered without HTML.
- **Retrieval is vector-only** (no keyword or hybrid search), and answer quality isn't measured yet. Both are Phase 2 ([roadmap](docs/product/roadmap.md)).
- **Local disk storage and a single worker.** Fine for a demo; object storage and scaling are listed in the roadmap.

## Repository layout

```text
apps/backend/        Express API + BullMQ worker (one codebase, two entrypoints)
  prisma/            schema.prisma + migrations (pgvector parts hand-written)
  src/config/        validated environment
  src/http/          app, middleware, routes
  src/queue/         queue definitions
  src/server.ts      API entrypoint
  src/worker.ts      worker entrypoint
apps/web/            Next.js frontend + custom server that proxies /api/* (D-44)
docs/                design docs, split by topic (index: docs/README.md)
.claude/commands/    Claude Code slash commands: /start-step, /wrap-up, /debug
samples/             fictional sample documents with known-answer questions
```
