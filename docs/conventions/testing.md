# Testing conventions

**Read when:** writing or running tests. **Owns:** test types, test infrastructure, required coverage per area.

## Types

| Type | Location | Uses | Runs in CI |
|---|---|---|---|
| Unit | `src/**/*.test.ts` | Pure functions, services with fakes, `createApp` with fake deps via supertest | Yes |
| Integration | `src/**/*.int.test.ts` | Real Postgres + Redis (`documind_test` database) | Yes (CI service containers: `pgvector/pgvector:pg16`, `redis:7-alpine`) |

Run: `pnpm test` (unit) and `pnpm test:int` (integration; needs `docker compose up -d`). The integration setup creates `documind_test` if missing, runs `prisma migrate deploy` on it, and refuses any database whose name doesn't end in `_test`. Tests truncate all tables and flush Redis database 1 between tests; they run one file at a time. Override with `TEST_DATABASE_URL` / `TEST_REDIS_URL`. Test fakes live in `src/testing/fakes.ts` and `src/testing/processing-fakes.ts` (fake embeddings, in-memory processing repository), integration helpers in `src/testing/integration.ts`.

## Rules

- `NODE_ENV=test` silences the logger.
- Never call real Ollama or Gemini in tests. Use a fake `EmbeddingProvider` (deterministic vectors, e.g., derived from a hash of the text) and a fake `LlmProvider` that yields scripted tokens.
- Extractor test documents are generated in code (`src/testing/document-fixtures.ts`: `buildPdf`, `buildDocx`, `buildZip`), so the repo holds no binary samples. If a real sample file is ever needed, it goes in `apps/backend/test/fixtures/` and must be tiny and public/synthetic.
- A bug fix comes with a test that fails without the fix.

## Required coverage per area

| Area | Must test |
|---|---|
| Config | Defaults, invalid values, cross-field rules |
| Auth | See the list at the end of `flows/auth.md` |
| Upload | Signature/MIME/extension rejection, size limit, document limit, duplicate hint, cross-workspace 404 |
| Chunking | Sizes and overlap, page ranges, empty input, very long paragraph |
| Processing | Retry produces no duplicate chunks; deleted-while-processing writes nothing; permanent vs. transient failure handling; status consistency between document and job |
| Retrieval | Workspace isolation, deleted documents excluded, other embedding models excluded |
| Chat | Citation validation, FAILED message on stream error, empty-workspace path |
| Deletion | Hidden right away; file removed; cleanup is safe to repeat |
| Acceptance | The whole MVP flow through the real app wiring (`src/acceptance.int.test.ts`): register → upload → process → ask → cited answer → reopen → delete → purge |
| Web | Proxy against real sockets (IP overwrite, host escape, streaming, aborts, uploads); SSE parsing; components with Testing Library |
