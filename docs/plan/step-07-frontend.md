# Step 7: Frontend

**Read first:** `../../apps/web/CLAUDE.md`, the API tables in `../flows/auth.md` and `../flows/rag-chat.md`, and the upload response in `../flows/upload-processing.md`.

## Scope

Next.js App Router app with Tailwind (+ shadcn/ui): `/login`, `/register`, `/documents` (upload, status list with polling while anything is QUEUED/PROCESSING, delete), `/chat` and `/chat/[id]` (conversation list, streaming answer, citation chips showing document + page; "Document deleted" for missing sources).

## Rules

- `/api/*` rewrites to the Express API (`next.config` rewrites) so cookies are same-site (D-25).
- The proxy must overwrite `X-Forwarded-For` with the browser's IP (not append to a client-sent value); check it with a test. Without it auth rate limiting breaks; see "Client IP" in `flows/auth.md`.
- Read SSE with `fetch` + `ReadableStream` (POST), not EventSource.
- Server components check the session through `/api/auth/me`; redirect to `/login` when it returns 401.
- No direct DB access from Next.js. The Express API is the only backend.

## Acceptance

The full acceptance flow in `../product/scope.md` works in the browser.

**As built:**
- `/api/*` goes through a custom server (`apps/web/server.ts`) instead of `next.config` rewrites (D-44). Rewrites forwarded a spoofed `X-Forwarded-For` in a test; the proxy test now checks that it is overwritten.
- Plain Tailwind components in `components/ui.tsx` instead of shadcn/ui: four small components didn't justify the generator and its dependencies.
- Deletes use the browser's confirm dialog.
- `/chat/[[...id]]` is one client component; switching conversations uses `history.pushState`, so a streaming answer isn't torn down by a navigation.
- Checked in the browser: register → upload → Ready → ask → streamed answer with an S1 chip and excerpt → reload reopens it → after deleting the document the chip shows "Document deleted".
