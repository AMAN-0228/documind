# Open questions

**Read when:** a step needs a choice that isn't made yet. **Owns:** unresolved choices only. Remove an item once decided (and record it in `decisions.md`). Never invent an answer: propose and ask.

| # | Question | Needed by | Current proposal |
|---|---|---|---|
| Q1 | Exact Gemini generation model; current free-tier limits; data terms | Step 5 | Check the current Gemini model list and terms at that step |
| Q2 | Chunking parameters | Step 4 | ~500 tokens, ~75 overlap, split on paragraphs, don't merge across PDF pages unless a paragraph continues; tune in Phase 2 |
| Q3 | Upload limits | Step 3 | 20 MB per file, 50 documents per user (already in `.env.example`) |
| Q4 | Hosted demo target (web, API, worker, Postgres, Redis) | Phase 2 step 5 | One server running web, API and worker as Docker Compose containers; managed Postgres (pgvector) and Redis; R2 for files. Constraints and alternatives below. |
| Q5 | Purge delay after soft delete | Step 6 | Purge immediately via cleanup job; no recycle bin |
| Q6 | Token counting method for chunk sizes | Step 4 | Approximate (chars / 4) in MVP; exact tokenizer only if the evaluation shows it matters |

## Q4 notes: hosted deployment

Not decided; this records what constrains the choice.

- **Processes are not servers.** D-03 makes web, API and worker separate processes. They can share one machine or be split. At demo scale splitting adds cost and moving parts for no benefit, and moving the worker out later is only a deployment change.
- **API and worker share files until R2.** With local storage (D-07) the API saves uploads and the worker reads them from the same disk, so they can't run on different machines until storage moves to R2 (planned for the hosted demo in `product/roadmap.md`).
- **`trust proxy` must change.** It is `loopback` (D-34), which assumes Next.js and the API are on the same machine. Separate containers, separate servers or Vercel all break that. Set it to the proxy's actual network, and keep the rule that the proxy overwrites `X-Forwarded-For` (`flows/auth.md`).
- **Cookies don't constrain it.** The browser only talks to Next.js (D-25), so any split keeps cookies same-site.
- **No Ollama on the server.** The hosted demo uses Gemini embeddings in its own database (D-22).
- **Alternative:** Next.js on Vercel, with the API and worker on one container host. Workable, but Vercel's own `X-Forwarded-For` handling and the cross-host proxy need more changes to the IP and trust-proxy setup than a single host.
