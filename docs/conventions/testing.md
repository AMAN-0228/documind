# Testing conventions

**Read when:** writing or running tests. **Owns:** test types, test infrastructure, required coverage per area.

## Types

| Type | Location | Uses | Runs in CI |
|---|---|---|---|
| Unit | `src/**/*.test.ts` | Pure functions, services with fakes, `createApp` with fake deps via supertest | Yes |
| Integration | `src/**/*.int.test.ts` | Real Postgres + Redis (`documind_test` database) | From Step 3 (CI adds Postgres/Redis service containers then) |

Run: `pnpm test` (unit). Integration (once added): `pnpm --filter @documind/backend test:int`, which applies migrations to `documind_test` and truncates tables between tests.

## Rules

- `NODE_ENV=test` silences the logger.
- Never call real Ollama or Gemini in tests. Use a fake `EmbeddingProvider` (deterministic vectors, e.g., derived from a hash of the text) and a fake `LlmProvider` that yields scripted tokens.
- Sample files for extractor tests go in `apps/backend/test/fixtures/` and must be tiny and public/synthetic.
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
