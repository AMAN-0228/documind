# apps/web

Next.js frontend, built in Step 7 (`docs/plan/step-07-frontend.md`). Not scaffolded yet.

- The browser only talks to Next.js; `/api/*` is rewritten to the Express API so the session cookie stays same-site (D-25).
- Never access the database from Next.js; call the API.
- Chat streaming: POST with `fetch` and read the SSE stream manually (protocol in `docs/flows/rag-chat.md`).
- API contracts: `docs/flows/auth.md`, `docs/flows/upload-processing.md`, `docs/flows/rag-chat.md`.
