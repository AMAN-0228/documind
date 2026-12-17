# Deletion flow

**Read when:** implementing or changing any delete. **Owns:** deletion orchestration and retention rules (D-19, D-21).

Deletion spans PostgreSQL, Redis/BullMQ and file storage. A SQL cascade can't delete files or stop a running worker, so **never implement deletion as a bare `DELETE ... CASCADE`.**

## Document delete (Step 6): `DELETE /documents/:id` → 202

1. Transaction: set `deleted_at = now()` (404 if not in the user's workspace or already deleted).
2. From now on the document is excluded from lists, retrieval and new chat context (every query filters `deleted_at IS NULL`).
3. Remove queued BullMQ jobs for its processing jobs (`queue.remove(jobId)`; ignore "not found" or "locked").
4. A running worker re-checks `deleted_at` inside its final transaction and stops (D-28).
5. Cleanup (in the sweeper, or a `cleanup` job enqueued right away): delete the stored file (missing file = success) → delete the document row (chunks and jobs cascade).
6. Cleanup is safe to retry: each step tolerates its work already being done.

No recycle bin in MVP. Purge timing: open question Q5 (proposal: right away).

## Citations after a source is deleted (D-21)

Assistant messages and their citation snapshots stay. The UI shows the source as "Document deleted" and doesn't offer to open it. Snapshots hold only a short excerpt, never full document text.

## Other deletes

| What | Behavior |
|---|---|
| Conversation | `DELETE /conversations/:id` hard-deletes it; messages cascade. Documents are unaffected. |
| Session | Logout deletes the row. |
| User account | Not in MVP UI. If added: soft-delete all documents and run cleanup → delete workspace → delete user (the RESTRICT FK forces this order). |
