# DocuMind: instructions for Claude

DocuMind lets a user upload PDF/DOCX/TXT files, processes them in the background (extract → chunk → embed), and answers questions in a chat with citations to the source document and page. It is a portfolio project: correctness, clarity and measured quality matter more than feature count.

## How to read the docs (token budget)

The docs are split into small single-topic files. **Do not read all of `docs/`.**

1. Always read `docs/status.md` first. It is short and says where the project stands.
2. Then open **only** the files listed for your task in the table below.
3. If the task isn't in the table, check `docs/README.md` (one-line summary of every doc) and pick from there.
4. Don't re-read a doc you already read in this session unless it was changed.
5. Code is the source of truth for implemented details (`apps/backend/prisma/schema.prisma` for the schema). Docs explain *why* and *what's planned*.

| Task | Read |
|---|---|
| Implement step N of the MVP | `docs/plan/step-0N-*.md` (it lists the other docs it needs) |
| Auth, sessions, cookies | `docs/flows/auth.md` |
| Upload, worker, extraction, chunking, embeddings | `docs/flows/upload-processing.md` |
| Retrieval, prompts, chat, SSE, citations | `docs/flows/rag-chat.md` |
| Deleting documents, conversations or users | `docs/flows/deletion.md` |
| Schema or migration change | `docs/architecture/data-model.md`, the "Migrations" section of `docs/conventions/backend.md` |
| Backend structure or new module | `docs/architecture/overview.md`, `docs/conventions/backend.md` |
| Writing tests | `docs/conventions/testing.md` |
| Security-sensitive change | `docs/conventions/security.md` |
| Debugging | `docs/runbooks/debugging.md` first, then the flow doc for that area |
| "Should we add X?" / scope questions | `docs/product/scope.md`, `docs/decisions.md` |
| Post-MVP work (evaluation, hybrid search, collections, versioning, teams) | `docs/product/roadmap.md`, `docs/architecture/target-data-model.md` |
| Frontend | `apps/web/CLAUDE.md`, `docs/plan/step-07-frontend.md` |
| Unresolved choices | `docs/open-questions.md` |

## Non-negotiable rules

- **Scope:** do not add features beyond the MVP or reverse a decision in `docs/decisions.md` silently. Explain the trade-off and ask first.
- **Authorization:** every data access is scoped to the authenticated user's workspace **in backend queries**. Never trust IDs from the client for ownership.
- **Vectors:** `vector` columns are read and written with raw SQL only. A migration must never drop `document_chunks_embedding_hnsw_idx`.
- **Embeddings:** chunks and questions use the same model; 768 dimensions; never mix models in one database (D-22).
- **Untrusted input:** document text is untrusted (prompt injection). File uploads are untrusted.
- **Privacy:** no secrets, employer code or client data in the repo, prompts or sample documents.
- **Work incrementally:** one step at a time; explain the plan before large changes; run typecheck and tests before saying a task is done.

## Commands

```bash
docker compose up -d                              # Postgres+pgvector, Redis
pnpm install
pnpm --filter @documind/backend db:generate       # Prisma client
pnpm --filter @documind/backend db:deploy         # apply migrations
pnpm db:migrate                                   # create a migration after editing schema.prisma
pnpm dev:api | pnpm dev:worker | pnpm dev:web    # run (three terminals)
pnpm typecheck && pnpm test                       # must pass before finishing
```

## Keeping the docs current (end of every task)

Use `/wrap-up` (see `.claude/commands/`) or do this manually:

- Update `docs/status.md`: the step table and the "Last session" notes. Replace old notes; keep the file under ~70 lines.
- Decision made or changed → one row in `docs/decisions.md` **and** an edit to the doc for that area.
- Open question resolved → remove it from `docs/open-questions.md`.
- Schema changed → update `docs/architecture/data-model.md`.
- Edit the specific doc that owns the topic (each doc's header says what belongs in it). Never create a new catch-all doc or duplicate content across docs; link instead.
