# apps/web

Next.js frontend (App Router, Tailwind), built in Step 7 (`docs/plan/step-07-frontend.md`).

- `server.ts` is the entrypoint (`pnpm dev:web`): a custom server that proxies `/api/*` to the Express API (`server/api-proxy.ts`) and hands everything else to Next.js. Not `next.config` rewrites: they forward a client-sent `X-Forwarded-For` (D-44).
- The browser only talks to Next.js, so the session cookie stays same-site (D-25). Never access the database from Next.js; call the API.
- Server components check the session with `getSession()` (`lib/session.ts`, calls `GET /auth/me`). Client components call the API with `api()` (`lib/api.ts`).
- Chat streaming: POST with `fetch` and read the SSE stream with `readSse` (`lib/sse.ts`, `lib/chat-stream.ts`); protocol in `docs/flows/rag-chat.md`.
- API contracts: `docs/flows/auth.md`, `docs/flows/upload-processing.md`, `docs/flows/rag-chat.md`. Response types: `lib/types.ts`.
- Tests sit next to the code (`*.test.ts(x)`, vitest + Testing Library, jsdom); `test/fetch-mock.ts` routes `fetch`, `test/navigation-mock.ts` mocks `next/navigation`.
- Imports use `.ts`/`.tsx` extensions, like the backend.
