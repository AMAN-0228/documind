# Debugging runbook

**Read when:** something is broken. Read this before digging into code. **Owns:** known problems and their fixes. Add an entry whenever you solve a non-obvious problem (symptom → cause → fix, ≤ 4 lines).

## Quick checks

1. `curl localhost:4000/health` → tells you whether the DB or Redis is down.
2. `docker compose ps` → are the containers healthy?
3. Worker logs: is the job being picked up? Look up the `processing_jobs` row for the document (`status`, `attempts`, `error_message`).
4. `curl localhost:11434/api/tags` → is Ollama running and is `embeddinggemma` pulled?

## Known issues

| Symptom | Cause | Fix |
|---|---|---|
| `Cannot find module '../generated/prisma/client.ts'` | Prisma client not generated | `pnpm --filter @documind/backend db:generate` |
| `PrismaConfigEnvError: DATABASE_URL` | No `.env` in `apps/backend` | `cp apps/backend/.env.example apps/backend/.env` |
| Generated migration drops `document_chunks_embedding_hnsw_idx` | Prisma doesn't know about the hand-written index | Delete that line from the migration before applying it |
| `type "vector" does not exist` | Using a Postgres image without pgvector | Use the `pgvector/pgvector:pg16` image from `docker-compose.yml` |
| Prisma error reading `embedding` | `Unsupported` column selected through Prisma | Use raw SQL for chunks; never `include` or `select` the embedding |
| `Invalid environment configuration` at startup | Missing or invalid env var | The message lists each problem; fix `.env` |
| `[ioredis] ... ECONNREFUSED` warnings | Redis down | `docker compose up -d redis`; the clients reconnect on their own |
| BullMQ `Missing lock` / jobs stuck active | Worker killed mid-job or event loop blocked | The stalled-job check retries it; long CPU work (PDF parsing) should yield, or lower concurrency |
| Job added but never processed | Queue name mismatch, or the worker isn't running | Check `DOCUMENT_PROCESSING_QUEUE`; run `pnpm dev:worker` |
| Re-enqueue does nothing | A job with the same ID still exists in Redis (by design, D-27) | Check that job's state; remove it if it's failed and should be retried |
| Vector query returns fewer than k rows | Filtered HNSW | See the pgvector notes in `architecture/data-model.md` |
| Gemini 429 | Free-tier rate limit | Expected; surfaced as `LLM_BUSY`. Check current quotas |
| Ollama returns wrong dimension count | Wrong model configured | `EMBEDDING_MODEL=embeddinggemma`; the config enforces 768 |
