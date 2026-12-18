# Decisions log

**Read when:** checking whether something is already decided, or recording a decision. **Owns:** the list of decisions. Details live in the doc named in the last column.
Rule: don't reverse a Confirmed decision silently. Explain the trade-off and ask the owner (Aman).

| ID | Decision | Status | Details |
|---|---|---|---|
| D-01 | Build DocuMind as an AI document-intelligence / RAG app | Confirmed | product/scope.md |
| D-02 | MVP = upload → processing → semantic retrieval → cited Q&A → chat history | Confirmed | product/scope.md |
| D-03 | Modular monolith; API and worker are separate processes in one backend codebase | Confirmed | architecture/overview.md |
| D-04 | Frontend Next.js/React/TS; backend Express/Node/TS | Confirmed | architecture/overview.md |
| D-05 | PostgreSQL + pgvector; Prisma with raw SQL for vectors | Confirmed | architecture/data-model.md |
| D-06 | Redis + BullMQ for background processing | Confirmed | flows/upload-processing.md |
| D-07 | Local filesystem storage for MVP; Cloudflare R2 later | Confirmed | flows/upload-processing.md |
| D-08 | Ollama for local embeddings | Superseded by D-22 | |
| D-09 | Gemini for generation; verify free-tier limits and data terms | Confirmed; model, limits and terms in D-42 | flows/rag-chat.md |
| D-10 | No collections in MVP | Confirmed | product/roadmap.md |
| D-11 | No document versioning in MVP | Confirmed | product/roadmap.md |
| D-12 | Restoring a version creates a new version; history is never rewound | Confirmed | product/roadmap.md |
| D-13 | Search uses the active version once versioning exists | Confirmed | product/roadmap.md |
| D-14 | Moving a document between collections never re-processes it | Confirmed | product/roadmap.md |
| D-15 | Keep a durable `processing_jobs` record; BullMQ only executes | Confirmed | flows/upload-processing.md |
| D-16 | One personal workspace per user in MVP | Confirmed | architecture/data-model.md |
| D-17 | SSE streaming for answers, from the first release | Confirmed | flows/rag-chat.md |
| D-18 | One canonical Markdown context file | Superseded by D-33 | |
| D-19 | Deletion: hide first, then async cleanup and purge | Confirmed; purge timing in D-43 | flows/deletion.md |
| D-20 | Deleting a collection (later) sets `collection_id` to null | Confirmed | product/roadmap.md |
| D-21 | Messages and citation snapshots survive source deletion; source shown as unavailable | Confirmed | flows/deletion.md |
| D-22 | Embeddings: Ollama `embeddinggemma` (768) in dev; `gemini-embedding-001` @768 for the hosted demo in a separate DB; model recorded per document; never mixed | Confirmed | flows/upload-processing.md |
| D-23 | Phase 2 order: evaluation → hybrid search → reranking, each measured | Confirmed | product/roadmap.md |
| D-24 | Auth: httpOnly cookie sessions in Postgres (hashed tokens), argon2id, in Express | Confirmed | flows/auth.md |
| D-25 | Next.js proxies `/api/*` to Express so cookies are same-site | Confirmed | flows/auth.md |
| D-26 | `documents.processing_status` is user-facing truth; `processing_jobs` is history; updated in one transaction | Confirmed | flows/upload-processing.md |
| D-27 | BullMQ `jobId` = `processing_jobs.id`; sweeper re-enqueues stale `QUEUED` jobs | Confirmed | flows/upload-processing.md |
| D-28 | Worker computes first, then replaces chunks + completes in one transaction after re-checking deletion | Confirmed | flows/upload-processing.md |
| D-29 | LLM sees `[S1]…` labels; server maps and validates; SSE sends tokens then one `citations` event | Confirmed | flows/rag-chat.md |
| D-30 | Chunks store nullable `page_start`/`page_end` and `workspace_id` (composite FK) | Confirmed | architecture/data-model.md |
| D-31 | Messages have `status` COMPLETED/FAILED; failed generations kept with partial content | Confirmed | flows/rag-chat.md |
| D-32 | Repository lives at `~/Documents/documind` | Confirmed | |
| D-33 | Docs are split into small single-topic files routed from `CLAUDE.md`; `PROJECT_CONTEXT.md` retired | Confirmed (17 Dec 2026) | docs/README.md |
| D-34 | Auth rate limit: 10 per IP + email and 50 per IP; only failed logins count (successes refunded); HMAC-keyed emails; IPv6 by /64; `trust proxy` from `TRUST_PROXY` (default loopback; `true` refused) | Confirmed (17 Dec 2026) | flows/auth.md |
| D-35 | Deny by default: every router mounted after `app.use(requireAuth)` in `createApp` needs a session; unknown routes without a session get 401 | Confirmed (17 Dec 2026) | conventions/backend.md |
| D-36 | Upload limits (Q3): 20 MB per file, 50 non-deleted documents per user; limit re-checked under a workspace row lock | Confirmed (17 Dec 2026) | flows/upload-processing.md |
| D-37 | Chunking (Q2): ~500 tokens, ~75-token overlap of whole sentences, split on paragraphs then sentences; chunks may cross PDF pages and record the page range | Confirmed (18 Dec 2026) | flows/upload-processing.md |
| D-38 | Token count (Q6): estimate, no tokenizer in MVP: one token per CJK character and per digit, the rest characters / 4; Ollama `truncate: true` as a safety net. Amended 18 Dec 2026 after PR #5 review: plain characters / 4 underestimated Chinese/Japanese 2–2.5× and digit tables 4× (measured) | Confirmed (18 Dec 2026, amended same day) | flows/upload-processing.md |
| D-39 | Sweeper replaces a job BullMQ finished or lost with a new job row (new id); at most 3 job rows per document, then FAILED | Confirmed (18 Dec 2026) | flows/upload-processing.md |
| D-40 | Processing limits: 2,000,000 extracted characters; PDF ≤ 1,000 pages; DOCX ≤ 2,000 entries and ≤ 50 MB uncompressed, both declared and real (each entry unpacked with a capped output before mammoth runs) | Confirmed (18 Dec 2026; real-size check added after PR #5 review) | flows/upload-processing.md, conventions/security.md |
| D-41 | Language: English is the language DocuMind is built, tested and evaluated for. Other languages are processed (no detection or rejection) but their search and answer quality is best-effort, not promised | Confirmed (18 Dec 2026) | product/scope.md |
| D-42 | Gemini (Q1): default model `gemini-3.5-flash-lite` via `GEMINI_MODEL` (amended 18 Dec 2026: `gemini-3.8-flash` took 74–120 s or timed out on the free tier, Flash-Lite answered in ~2 s with correct citations; compare answer quality in Phase 2); official `@google/genai` SDK, streaming, no SDK retries. Free-tier limits aren't published and change without notice: design for low limits (429/503 → `LLM_BUSY`, no retry) and limit questions to 10 per user per minute (fails open if Redis is down). Free-tier terms let Google use prompts and answers to improve its products (human review possible), so development uses public sample documents only; the hosted demo needs billing enabled or a "don't upload sensitive documents" notice (Q4) | Confirmed (18 Dec 2026) | flows/rag-chat.md |
| D-43 | Purge timing (Q5): no trash or recycle bin. A deleted document is hidden at once, and the worker's sweeper purges it on its next run (within about a minute): file first, then the row (chunks and jobs cascade). Considered and rejected: keeping deleted documents forever (the chunks hold the full text, and every query would have to keep skipping them) and a 30-day trash (too long, and no restore feature in the MVP) | Confirmed (18 Dec 2026) | flows/deletion.md |
| D-44 | `/api/*` is proxied by a custom Next.js server (`apps/web/server.ts` + `server/api-proxy.ts`), not `next.config` rewrites: rewrites pass a client-sent `X-Forwarded-For` through unchanged (measured 18 Dec 2026), which would let a browser choose the IP its login attempts are rate-limited under. The proxy sets `X-Forwarded-For` to the TCP peer, streams bodies both ways and closes the upstream request when the browser disconnects. Server components get the browser IP from a header the server overwrites (`x-documind-client-ip`) | Confirmed (18 Dec 2026) | flows/auth.md |
