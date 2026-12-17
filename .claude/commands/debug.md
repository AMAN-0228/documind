---
description: Debug a problem using the runbook first
argument-hint: <symptom or error message>
---
Debug this problem: $ARGUMENTS

1. Read `docs/runbooks/debugging.md` and check whether this is a known issue.
2. If it isn't, find which flow it belongs to (auth, upload/processing, rag-chat, deletion) and read only that doc in `docs/flows/`.
3. Reproduce the problem, or explain why you can't, before changing code. Find the root cause; don't just patch the symptom.
4. Fix it with a test that fails without the fix.
5. If the cause wasn't obvious, add a row to `docs/runbooks/debugging.md`.
