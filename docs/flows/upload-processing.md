# Upload and processing flow

**Read when:** working on upload, storage, the queue, the worker pipeline, extraction, chunking, embeddings, retries or the sweeper. **Owns:** this flow's rules (D-06, D-07, D-15, D-22, D-26–D-28, D-30, D-37–D-40).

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

Code: `src/modules/processing/` (handler in `pipeline.ts`), wired in `src/worker.ts`. Per job `{ documentId, processingJobId }`:

1. Load the document; if missing or `deleted_at` set → finish the job quietly (nothing to do).
2. Transaction: job → PROCESSING (`attempts += 1`, `started_at`) only if it is still QUEUED or PROCESSING; document → PROCESSING. If the job row is finished (e.g. the sweeper replaced it) or the document was deleted, nothing changes and the job ends quietly.
3. Read the file from storage. A missing file is a permanent failure.
4. **Extract** (`extract/`). Every extractor caps the text at 2,000,000 characters (D-40).
   - PDF: `pdfjs-dist` (Node build; no font rendering, scripts, forms or network fetches), text per page; record `page_count`. pdf.js gets the paths of its bundled CMaps and standard fonts: without CMaps, text in non-embedded fonts with a predefined CMap (common in Chinese/Japanese/Korean PDFs) comes out empty. Lines come from pdf.js's end-of-line marks; a gap of more than 1.8 line heights or an empty line starts a new paragraph. A page pdf.js can't parse is kept as an empty page (page numbers stay right) and logged; if no page can be parsed → "damaged" failure. More than 1,000 pages, a password or a damaged file → permanent failure. pdf.js works in memory, so its errors are always permanent, never retried. If every page is empty → permanent failure: "No extractable text found. Scanned documents are not supported yet."
   - DOCX: zip-bomb guard (D-40) before `mammoth` runs, because mammoth (JSZip) unpacks each entry in full and only then compares it with the declared size: (1) the ZIP's central directory: at most 2,000 entries and 50 MB declared uncompressed; (2) every entry unpacked with Node's zlib and `maxOutputLength` = the budget left, so the real total is ≤ 50 MB and memory stays bounded; only stored/deflate entries. Then `mammoth` raw text (paragraphs separated by blank lines). TXT: strict UTF-8. No page numbers for either.
5. **Normalize** (`normalize.ts`): unify line endings, remove NUL/control/zero-width characters and soft hyphens, turn tabs and unusual spaces into spaces and collapse them, trim around line breaks, keep paragraph breaks (one blank line), replace lone surrogates.
6. **Chunk** (`chunker.ts`, D-37): pack paragraphs into chunks of up to 500 estimated tokens. A longer paragraph is split at sentence ends; a longer sentence at a line break or space near the limit (a hard cut only if there is none). Each chunk after the first starts with the previous chunk's last whole sentences, up to 75 tokens (never the whole previous chunk). Chunks may cross PDF page breaks; `page_start`/`page_end` record the range. `token_count` is an estimate (D-38): one token per Chinese/Japanese/Korean character and per digit, plus the rest of the text / 4, rounded up. Measured with embeddinggemma on 2,000 characters: English 412 real tokens, Japanese 1,090, Chinese 1,235, a table of numbers 2,009; plain characters / 4 (500) was far too low for all but English. No chunks → the "no extractable text" failure.
7. **Embed** in batches of 32 texts via `EmbeddingProvider.embedDocuments`. Every vector must have exactly 768 finite numbers.
8. **Idempotent write (D-28):** one transaction: lock the document row (`SELECT … FOR UPDATE`, not deleted) and the job row (still PROCESSING), else roll back and stop → `DELETE` its chunks → insert all chunks (raw SQL, 100 rows per statement, vector as `'[…]'::vector`) → document COMPLETED with `embedding_model`, `embedding_dimensions`, `page_count`, `processing_error = null` → job COMPLETED, `completed_at`. The transaction may take up to 120 s.

Status rule (D-26): document and job status always change in the same transaction.

Concurrency: the same job can run twice at once (BullMQ re-runs a job whose lock it lost, e.g. after a Redis outage). So every transaction that touches both rows locks the **document first, then the job** (worker and sweeper alike; otherwise two of them can deadlock), and a job that is already COMPLETED or FAILED is never changed again: marking FAILED only applies to a job still QUEUED or PROCESSING, and only then touches the document. A late failure of a duplicate run therefore can't turn a COMPLETED document into FAILED.

Shutdown: on SIGTERM/SIGINT the worker stops the sweeper, stops taking jobs and finishes the job in progress before exiting (a 310-page PDF took ~11 s). If it is killed instead, BullMQ re-runs the job and the idempotent write makes that safe.

Known limitations (seen in testing, 18 Dec 2026):
- Some PDFs map ligature glyphs to the wrong characters in their fonts ("So1ware" for "Software"). Apple's PDFKit extracts the same text, so it's the file, not pdf.js; not fixed (guessing replacements would corrupt correct text).
- Paragraphs come from line gaps. A PDF whose own lines are broken mid-word (some text-to-PDF converters) keeps those breaks.

## Errors and retries

- BullMQ: 3 attempts, exponential backoff from 5 s (set in `src/queue/queues.ts`). BullMQ also restarts a job whose worker died (stalled job).
- Transient errors (embedding service unreachable, timeouts, 5xx or 404 "model not pulled", DB connection) → rethrow → BullMQ retries; the document stays PROCESSING. On the last attempt, mark document + job FAILED with "Processing failed after several attempts. Please upload the document again later."
- Permanent errors (`PermanentProcessingError`: corrupt, encrypted or unsupported file, no text, limits exceeded, missing file; or the embedding service rejecting the input, e.g. a 400 or a vector of the wrong size) → mark FAILED, then throw BullMQ's `UnrecoverableError` so it isn't retried.
- `processing_error` is shown to users: one of the fixed messages in `processing/errors.ts`, never a stack trace or file content. Logs carry error names and messages only, never the error object or file text.

## Sweeper (inside the worker process, every 60 s; D-39)

Code: `processing/sweeper.ts`. One run at a time; errors are logged and the next run tries again.

- For each job QUEUED for over 2 minutes or PROCESSING for over 15 minutes (non-deleted documents), ask BullMQ for the job's state. Candidates are read oldest first in pages of 100 with a cursor on (`created_at`, `id`), up to 1,000 per run, so a backlog of live jobs can't hide newer stuck ones:
  - waiting, delayed or active → leave it (BullMQ handles a dead worker itself);
  - unknown to BullMQ and QUEUED → enqueue again under the same id (the upload's enqueue failed);
  - otherwise (finished in BullMQ, or lost while PROCESSING) → mark the job row FAILED and create a new job row with a new id, document back to QUEUED, and enqueue it. Re-adding the old id would be ignored, because BullMQ keeps finished job ids. A document with 3 job rows is marked FAILED instead.
- Delete expired sessions.
- Purge soft-deleted documents: file, then row (D-43; see `deletion.md`).

## Embedding providers (D-22)

| | Development | Hosted demo |
|---|---|---|
| Model | Ollama `embeddinggemma` | `gemini-embedding-001`, `outputDimensionality: 768` |
| Endpoint | `POST {OLLAMA_BASE_URL}/api/embed` `{ model, input: string[] }` | Gemini `embedContent` / batch |
| Document input | `title: none \| text: {chunk}` (embeddinggemma's document prompt) | `taskType: RETRIEVAL_DOCUMENT` |
| Query input | `task: search result \| query: {question}` | `taskType: RETRIEVAL_QUERY` |

Prompt formats are from the embeddinggemma model card (checked 18 Dec 2026; max input 2,048 tokens). Ollama is called with `truncate: true` as a safety net (D-38): chunks are sized well inside the 2,048-token context, but if the estimate is wrong for unusual text, losing the end of one chunk (usually repeated by the overlap) beats failing the whole document. Record the model name on each document; retrieval ignores documents indexed with a different model than the one currently configured. Only the Ollama provider exists so far (`src/modules/embeddings/ollama.ts`); with `EMBEDDING_PROVIDER=gemini` the worker refuses to start until the hosted demo adds it.
