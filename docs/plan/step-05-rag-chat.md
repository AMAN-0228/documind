# Step 5: Retrieval and chat

**Read first:** `../flows/rag-chat.md`, `../architecture/data-model.md` (citation snapshot shape, pgvector notes). Q1 (Gemini model, limits, terms) is resolved as D-42.

## Scope

Conversations API, question embedding, vector retrieval, prompt builder, Gemini streaming provider, SSE endpoint, citation validation, message persistence (including FAILED).

## Files (expected)

- `src/modules/retrieval/retrieval.repository.ts` (raw SQL), `retrieval.service.ts`.
- `src/modules/chat/llm-provider.ts`, `gemini.ts` (official Google GenAI SDK, streaming, AbortSignal).
- `src/modules/chat/prompt.ts` (pure), `citations.ts` (pure: parse labels, validate, build snapshots).
- `src/modules/chat/sse.ts` (helpers to write events), `conversations.service.ts`, `conversations.routes.ts`.
- `GEMINI_MODEL` env var.

As built: also `chat/conversations.repository.ts`, `conversations.schemas.ts`, `testing/chat-fakes.ts`; a per-user question limit (D-42); the API refuses to start without `GEMINI_API_KEY`.

## Acceptance

Asking about an uploaded sample document streams an answer with valid citations; history reloads; invented labels are dropped; a provider error saves a FAILED message and sends an `error` event; another workspace's chunks are never retrieved. Chat and retrieval tests from `conventions/testing.md` pass.
