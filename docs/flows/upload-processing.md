# Upload and processing flow

**Read when:** working on upload, storage, the queue, the worker pipeline, extraction, chunking, embeddings, retries or the sweeper. **Owns:** this flow's rules (D-06, D-07, D-15, D-22, D-26–D-28, D-30).

## Upload (API, Step 3)

1. `requireAuth`.
2. Multipart upload (`multer` memory storage, limit `MAX_UPLOAD_MB`, exactly one file in the `file` field, file names decoded as UTF-8). Over the limit → 413 `FILE_TOO_LARGE`; no file, a second file or another field name → 400.
3. Validate: extension ∈ {pdf, docx, txt}; MIME type matches; file signature: PDF starts with `%PDF-`; DOCX is a ZIP (`PK\x03\x04`) that lists `word/document.xml` (so `.xlsx`/`.zip` don't pass); TXT must decode as UTF-8 with no NUL bytes. Empty files are rejected. Reject with 400 `UNSUPPORTED_FILE`. The stored MIME type is the canonical one for the extension; the file name is cut to its last path segment, stripped of control characters and capped at 255 characters (title = name without extension).
4. Enforce `MAX_DOCUMENTS_PER_USER` (count non-deleted documents) → 409 `DOCUMENT_LIMIT`. Checked early (cheap) and again inside step 7's transaction after `SELECT … FOR UPDATE` on the workspace row, so parallel uploads can't exceed it.
5. Compute SHA-256. If a non-deleted document in the workspace has the same checksum, still accept it but include `duplicateOf: <documentId>` in the response.
6. Generate `documentId`; storage key `workspaces/{workspaceId}/documents/{documentId}/original.{ext}`; write the file through `StorageProvider`.
7. One transaction: insert `documents` (QUEUED) + `processing_jobs` (QUEUED).
8. Enqueue with `jobId = processing_jobs.id`, then set `queue_job_id`. If enqueueing fails, log it and still return 201; the sweeper retries (D-27). The API's queue uses a fail-fast Redis connection plus a 2 s timeout, so a Redis outage never hangs an upload.
9. If the DB transaction fails after the file was written, delete the file (best effort).

Response 201: `{ document: { id, title, originalFileName, mimeType, fileSize, processingStatus, processingError, createdAt }, duplicateOf? }`. `fileSize` is a JSON number (the column is BIGINT).

Other endpoints: `GET /documents` → `{ documents: [...] }` (non-deleted, newest first; no pagination, at most 50) and `GET /documents/:id` → `{ document }` (404 if not in the user's workspace, deleted, or not a UUID). Same document shape as above.

## Worker pipeline (Step 4)

Per job `{ documentId, processingJobId }`:

1. Load the document; if missing or `deleted_at` set → finish the job quietly (nothing to do).
2. Transaction: document → PROCESSING; job → PROCESSING, `attempts += 1`, `started_at`.
3. Read the file from storage.
4. **Extract**
   - PDF: `pdfjs-dist`, text per page; record `page_count`. If total text is empty → permanent failure: "No extractable text found. Scanned documents are not supported yet."
   - DOCX: `mammoth` (raw text). TXT: UTF-8 text. No page numbers for either.
5. **Normalize:** unify line endings, collapse repeated whitespace, remove NUL/control characters, keep paragraph breaks.
6. **Chunk** (parameters: open question Q2): split on paragraphs and pack them up to the target size with overlap; record `page_start`/`page_end` for PDF; `token_count` approximated (Q6).
7. **Embed** in batches (e.g., 32 texts per call) via `EmbeddingProvider.embedDocuments`. Check every vector has exactly 768 numbers.
8. **Idempotent write (D-28):** one transaction: re-check the document exists and isn't deleted (else roll back and stop) → `DELETE` its chunks → insert all chunks (raw SQL) → document COMPLETED with `embedding_model`, `embedding_dimensions`, `page_count`, `processing_error = null` → job COMPLETED, `completed_at`.

Status rule (D-26): document and job status always change in the same transaction.

## Errors and retries

- BullMQ: 3 attempts, exponential backoff from 5 s (set in `src/queue/queues.ts`).
- Transient errors (embedding service unreachable, timeouts, DB connection) → throw → BullMQ retries. On the last attempt, mark document + job FAILED with a readable message.
- Permanent errors (corrupt or unsupported file, no text) → throw BullMQ's `UnrecoverableError` after marking FAILED, so it isn't retried.
- `processing_error` is shown to users: short and human, never a stack trace or file content.

## Sweeper (inside the worker process, every 60 s)

- Re-enqueue jobs still QUEUED after 2 minutes (same `jobId`, so no duplicates if one is already in Redis).
- Mark jobs stuck in PROCESSING for over 15 minutes as failed-and-retried (enqueue a new attempt).
- Delete expired sessions.
- Purge soft-deleted documents (Step 6; see `deletion.md`).

## Embedding providers (D-22)

| | Development | Hosted demo |
|---|---|---|
| Model | Ollama `embeddinggemma` | `gemini-embedding-001`, `outputDimensionality: 768` |
| Endpoint | `POST {OLLAMA_BASE_URL}/api/embed` `{ model, input: string[] }` | Gemini `embedContent` / batch |
| Document input | `title: none \| text: {chunk}` (embeddinggemma's document prompt) | `taskType: RETRIEVAL_DOCUMENT` |
| Query input | `task: search result \| query: {question}` | `taskType: RETRIEVAL_QUERY` |

Check the model card for the exact prompt format when implementing. Record the model name on each document; retrieval ignores documents indexed with a different model than the one currently configured.
