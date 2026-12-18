# Step 6: Deletion

**Read first:** `../flows/deletion.md`. Q5 resolved as D-43 (purge on the sweeper's next run, no trash).

## Scope

`DELETE /documents/:id` (soft delete + cancel queued jobs), cleanup/purge in the sweeper (or a cleanup job), the worker's deletion re-check (already in Step 4: verify it), `DELETE /conversations/:id` if Step 5 didn't add it.

## Acceptance

A deleted document disappears from lists and retrieval right away; its file and rows are purged; repeating cleanup is harmless; old answers keep their citation snapshots. Deletion tests from `conventions/testing.md` pass.

**As built:** `DELETE /documents/:id` → 202. Purge runs in the sweeper on its next run (no separate cleanup job, no trash). The worker re-check from Step 4 is covered by unit and integration tests, plus a new test for a purge during processing.
