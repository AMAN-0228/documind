# apps/backend

Express API (`src/server.ts`) and BullMQ worker (`src/worker.ts`), sharing one codebase.

- Conventions: `docs/conventions/backend.md`. Read it before writing backend code if you haven't this session.
- Schema truth: `prisma/schema.prisma`. Why it's shaped that way: `docs/architecture/data-model.md`.
- Vectors: raw SQL only; never drop `document_chunks_embedding_hnsw_idx` in a migration.
- Scope every query by `req.auth.workspaceId`.
- Tests sit next to the code (`*.test.ts`); fakes for Ollama and Gemini, never real calls.
- Before finishing: `pnpm typecheck && pnpm test` from the repo root.
