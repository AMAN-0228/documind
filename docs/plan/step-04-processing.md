# Step 4: Processing worker

**Read first:** `../flows/upload-processing.md` (the "Worker pipeline" section onward), `../architecture/data-model.md` (pgvector notes). Confirm open questions Q2 (chunking) and Q6 (token counting) with the owner first. Make sure `ollama pull embeddinggemma` has been run on the Mac.

## Scope

Extract → normalize → chunk → embed → idempotent write; retries and permanent failures; sweeper.

## Files (expected)

- `src/modules/processing/extract/{pdf,docx,txt}.ts` returning `{ pages: { pageNumber?: number; text: string }[] }`.
- `src/modules/processing/normalize.ts`, `chunker.ts` (pure, heavily unit-tested).
- `src/modules/embeddings/embedding-provider.ts`, `ollama.ts` (batching, timeout, dimension check).
- `src/modules/processing/pipeline.ts` (the job handler), `chunks.repository.ts` (raw SQL insert).
- `src/modules/processing/sweeper.ts`; start it from `worker.ts` with `setInterval`, and stop it on shutdown.
- Dependencies: `pdfjs-dist`, `mammoth`.
- Upload only checks DOCX by signature and part name. The worker must guard against zip bombs and oversized extracted text (cap the extracted size; fail the job as permanent).

## Acceptance

Uploading a sample PDF reaches COMPLETED with chunks and page ranges; running the job again doesn't duplicate chunks; a scanned or empty PDF fails with the readable message; deleting during processing writes no chunks; killing Redis or Ollama mid-run then restoring it recovers. Processing tests from `conventions/testing.md` pass.
