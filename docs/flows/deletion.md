# Deletion flow

**Read when:** implementing or changing any delete. **Owns:** deletion orchestration and retention rules (D-19, D-21, D-43).

Code: `documents/documents.service.ts` (`delete`), `documents/documents.repository.ts` (`softDelete`), `queue/enqueue.ts` (`removeProcessing`), `processing/sweeper.ts` (purge phase), `storage/local-storage.ts` (`delete`).

Deletion spans PostgreSQL, Redis/BullMQ and file storage. A SQL cascade can't delete files or stop a running worker, so **never implement deletion as a bare `DELETE ... CASCADE`.**

## Document delete (Step 6): `DELETE /documents/:id` → 202

1. Transaction: set `deleted_at = now()` and read the document's QUEUED/PROCESSING job ids (404 if not in the user's workspace or already deleted).
2. From now on the document is excluded from lists, retrieval, new chat context and the upload limit (every query filters `deleted_at IS NULL`).
3. Remove its queued BullMQ jobs (`queue.remove(jobId)`, 2 s timeout). Best effort: "not found", "locked" (running) and Redis errors are logged and ignored, because step 4 covers them. A running job is not interrupted.
4. A running worker re-checks `deleted_at` inside its final transaction and writes nothing (D-28).
5. **Purge (D-43)**, in the worker's sweeper on its next run (every 60 s, up to 50 purged and 500 looked at per run, so documents that keep failing are paged past and never block the rest): delete the stored file and its now-empty document folder (missing file = success) → delete the document row (chunks and jobs cascade). The row delete re-checks `deleted_at IS NOT NULL`. A file delete error keeps the row, so the next run retries. No trash or recycle bin.
6. Purge is safe to repeat: each step tolerates its work already being done. A worker still finishing the document holds its row lock; the purge waits and the worker has already written nothing.

## Citations after a source is deleted (D-21)

Assistant messages and their citation snapshots stay. The UI shows the source as "Document deleted" and doesn't offer to open it. Snapshots hold only a short excerpt, never full document text.

## Other deletes

| What | Behavior |
|---|---|
| Conversation | `DELETE /conversations/:id` hard-deletes it; messages cascade. Documents are unaffected. |
| Session | Logout deletes the row. |
| User account | Not in MVP UI. If added: soft-delete all documents and run cleanup → delete workspace → delete user (the RESTRICT FK forces this order). |
