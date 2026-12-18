# Security checklist

**Read when:** touching auth, uploads, queries, prompts, logging or config. **Owns:** security requirements. Details for each flow are in that flow's doc.

All items checked against the code in Step 8 (18 Dec 2026). Re-check the affected items when a change touches them.

- [x] Passwords hashed with argon2id; never logged or returned.
- [x] Every protected route uses `requireAuth`; every query is scoped by `req.auth.workspaceId` (and `userId` for conversations).
- [x] Ownership failures return 404.
- [x] Session cookie httpOnly, SameSite=Lax, Secure in production; only the token hash is stored.
- [x] Non-GET requests with a foreign `Origin` are rejected (403).
- [x] Login/register rate-limited.
- [x] Uploads: size limit, extension + MIME + signature checks; stored outside any public directory under a generated key (never the user's file name).
- [x] Processing treats files as hostile: extracted text capped, PDF page cap, DOCX entry count and size checked before mammoth unpacks it: declared sizes, then each entry unpacked with a capped output so the real total is ≤ 50 MB (D-40). A crafted DOCX can't make the worker unpack more than that. Accepted MVP risk: pdf.js unpacks compressed PDF streams with no size cap, so a crafted PDF can still use a lot of memory; the real fix is extracting in a child process with a memory limit (post-MVP).
- [x] Document text treated as untrusted: delimited in prompts, flagged as data in the system prompt; the model has no tools in MVP.
- [x] Citations validated server-side; the model can't invent sources.
- [x] Raw SQL only through parameterized tagged templates.
- [x] Secrets only in `.env` (git-ignored); `.env.example` has no real values.
- [x] Errors shown to users contain no stack traces, file contents or secrets.
- [x] Only public or synthetic documents go to third-party AI services; check the Gemini data terms before accepting public uploads on the demo.
- [x] `helmet` stays enabled; JSON body limit stays small (1 MB); uploads use their own limit.
- [x] Web pages send `X-Frame-Options: DENY`, `nosniff`, a strict `Referrer-Policy` and a `Permissions-Policy` (`apps/web/next.config.ts`). No CSP yet (needs Next.js nonces; known limitation).
- [x] The `/api` proxy only ever talks to `API_URL`: the upstream URL is the API origin plus the path, so `/api//other.host` can't carry the session cookie elsewhere. Answers are rendered as React elements, never as HTML.
