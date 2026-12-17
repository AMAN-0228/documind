# Step 6: Deletion

**Read first:** `../flows/deletion.md`. Resolve open question Q5 (purge timing) first.

## Scope

`DELETE /documents/:id` (soft delete + cancel queued jobs), cleanup/purge in the sweeper (or a cleanup job), the worker's deletion re-check (already in Step 4: verify it), `DELETE /conversations/:id` if Step 5 didn't add it.

## Acceptance

A deleted document disappears from lists and retrieval right away; its file and rows are purged; repeating cleanup is harmless; old answers keep their citation snapshots. Deletion tests from `conventions/testing.md` pass.
