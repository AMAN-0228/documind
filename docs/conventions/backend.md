# Backend conventions

**Read when:** writing or reviewing backend code. **Owns:** how code is organized and written in `apps/backend`.

## Structure

- Domain code goes in `src/modules/<name>/`: `*.routes.ts` (thin Express router: parse → call service → respond), `*.service.ts` (business rules, transactions), optional `*.repository.ts` for raw SQL, `*.schemas.ts` (zod), `*.test.ts` next to the code.
- Infrastructure clients live in `src/lib/`. Don't create a module or abstraction before a step needs it.
- Dependencies are injected: `createApp(deps)` receives services and clients; entrypoints (`server.ts`, `worker.ts`) build the real ones. Tests pass fakes. No module-level singletons except `logger`.
- ESM with explicit `.ts` import extensions (`import { x } from "./x.ts"`); `verbatimModuleSyntax`, so use `import type` for types.
- Prisma client import path: `src/generated/prisma/client.ts` (generated, git-ignored; run `db:generate`).

## Requests and errors

- Deny by default (D-35): in `createApp`, public routes (health, auth) are mounted before `app.use(authenticated)`; every router mounted after it requires a session. Mount new feature routers there, never above it.
- Validate every body, param and query with zod; a `ZodError` becomes a 400 `VALIDATION_ERROR` automatically.
- Throw `AppError` (or the helpers `notFound`, `badRequest`, `unauthorized`, `forbidden`) for expected failures. Anything else becomes a generic 500 and is logged.
- Error JSON: `{ "error": { "code": "UPPER_SNAKE", "message": "human text", "details"?: … } }`.
- Ownership failures return 404, not 403, so we don't reveal that a resource exists.
- Express 5 forwards rejected promises from async handlers automatically; don't wrap them in try/catch just to call `next`.

## Configuration

Read settings only through `getEnv()`. A new variable goes into the zod schema in `src/config/env.ts`, into `.env.example` with a comment, and gets a test if it has rules.

## Logging

`req.log` inside requests; `logger` elsewhere. Log IDs and counts, never file contents, chunk text, prompts with document text, passwords, tokens or API keys. Log errors as `describeError(err)` (`src/lib/errors.ts`): `err.message` is empty for some errors (a refused connection), and the error object itself can be huge. Every BullMQ `Queue`/`Worker` and Redis connection gets an `error` listener, or the library prints raw errors to the console.

## Database

- Use transactions (`prisma.$transaction(async (tx) => …)`) whenever more than one row must change together (status updates, registration, the final processing write).
- Raw SQL only through tagged templates: `$queryRaw\`…${value}…\`` / `$executeRaw`. **Never** `$queryRawUnsafe` with any input.
- Every query on user data filters by `workspace_id` from `req.auth`.
- Redis on the request path (rate limiting, enqueueing, health) uses `createRequestRedisConnection` (fails fast, no offline queue) plus a timeout. `createRedisConnection` (BullMQ settings, waits forever) is for workers only.

## Migrations

- Edit `prisma/schema.prisma` → `pnpm db:migrate` (`prisma migrate dev --name <change>`) → review the generated SQL before applying.
- Prisma doesn't know the hand-written HNSW index. **If a generated migration contains `DROP INDEX "document_chunks_embedding_hnsw_idx"`, delete that line.**
- Hand-written SQL (extensions, vector indexes, CHECK constraints) goes at the end of the migration with a comment.
- Never edit a migration that has already been applied anywhere; add a new one.
- After a schema change, update `docs/architecture/data-model.md`.

## Style

TypeScript strict; no `any` without a comment explaining why. Small functions with clear names. A comment explains *why*, not *what*. Keep the external API in camelCase JSON; DB columns stay snake_case via `@map`.
