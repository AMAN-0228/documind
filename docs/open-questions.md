# Open questions

**Read when:** a step needs a choice that isn't made yet. **Owns:** unresolved choices only. Remove an item once decided (and record it in `decisions.md`). Never invent an answer: propose and ask.

| # | Question | Needed by | Current proposal |
|---|---|---|---|
| Q4 | Hosted demo target (web, API, worker, Postgres, Redis) | Phase 2 step 5 | One server running web, API and worker as Docker Compose containers; managed Postgres (pgvector) and Redis; R2 for files. Constraints and alternatives below. |
| Q5 | Purge delay after soft delete | Step 6 | Purge immediately via cleanup job; no recycle bin |

## Q4 notes: hosted deployment

Not decided; this records what constrains the choice.

- **Processes are not servers.** D-03 makes web, API and worker separate processes. They can share one machine or be split. At demo scale splitting adds cost and moving parts for no benefit, and moving the worker out later is only a deployment change.
- **API and worker share files until R2.** With local storage (D-07) the API saves uploads and the worker reads them from the same disk, so they can't run on different machines until storage moves to R2 (planned for the hosted demo in `product/roadmap.md`).
- **Set `TRUST_PROXY` for the chosen layout.** The default `loopback` (D-34) assumes Next.js and the API share a machine. Separate containers or servers need the proxy's address or subnet in `TRUST_PROXY`; the rule that the proxy overwrites `X-Forwarded-For` still holds (`flows/auth.md`).
- **Cookies don't constrain it.** The browser only talks to Next.js (D-25), so any split keeps cookies same-site.
- **No Ollama on the server.** The hosted demo uses Gemini embeddings in its own database (D-22).
- **Gemini data terms (D-42).** On the free tier Google may use prompts, answers and embedded document text to improve its products. Before real visitors upload files, either enable billing on the Gemini project (paid terms: no training) or show a "don't upload sensitive documents" notice on upload.
- **Give the worker time to stop.** On SIGTERM it finishes the job in progress (~11 s for a 310-page PDF), but `docker stop` kills after 10 s by default. Set a longer grace period (e.g. `stop_grace_period: 2m`) for the worker container; a killed job is re-run safely, just wastefully.
- **Alternative:** Next.js on Vercel, with the API and worker on one container host. Workable, but Vercel's own `X-Forwarded-For` handling and the cross-host proxy need more changes to the IP and trust-proxy setup than a single host.
