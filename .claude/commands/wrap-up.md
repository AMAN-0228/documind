---
description: Finish a task, verify, and update the project docs
---
Wrap up the current task:

1. Run `pnpm typecheck && pnpm test` and fix any failures.
2. Update `docs/status.md`: the step table, "What exists in code", and "Last session" (replace the previous notes; keep the file under ~70 lines).
3. If a decision was made or changed: add or update its row in `docs/decisions.md` and edit the doc that owns that topic.
4. If an open question was resolved: remove it from `docs/open-questions.md`.
5. If the schema changed: update `docs/architecture/data-model.md`.
6. If you solved a non-obvious problem: add a row to `docs/runbooks/debugging.md`.
7. Show me `git status` and propose a commit message. Don't commit unless I say so.
