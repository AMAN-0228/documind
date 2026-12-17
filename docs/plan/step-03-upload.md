# Step 3: Upload and documents API

**Read first:** `../flows/upload-processing.md` (the "Upload" section), `../architecture/data-model.md`, `../conventions/security.md`. Confirm open question Q3 (limits) with the owner first.

## Scope

`StorageProvider` + local implementation; `POST /documents` (multipart), `GET /documents`, `GET /documents/:id`; enqueue with deterministic job IDs. First integration-test setup (test database, CI service containers).

## Files (expected)

- `src/modules/storage/storage.ts` (interface), `local-storage.ts` (writes under `STORAGE_DIR`; rejects keys containing `..`).
- `src/modules/documents/file-validation.ts` (extension/MIME/signature), `documents.service.ts`, `documents.routes.ts`, `documents.schemas.ts`.
- `src/queue/enqueue.ts`: `enqueueProcessing(job)` using `jobId = processingJobId`.
- `vitest.int.config.ts`, a test DB helper, `test:int` script; CI adds Postgres (pgvector image) + Redis services.
- Dependency: `multer` (+ `@types/multer`).

## Acceptance

Upload → document row QUEUED + job row + BullMQ job with the same ID; invalid files rejected; limits enforced; duplicate hint returned; another user's document gives 404. Upload tests from `conventions/testing.md` pass.
