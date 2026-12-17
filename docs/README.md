# Docs index

Every doc starts with **Read when** / **Owns** lines. Read only what your task needs (see the routing table in `/CLAUDE.md`).

| File | One-line summary |
|---|---|
| `status.md` | Where the project stands: step table, last session notes, next action. **Read first.** |
| `decisions.md` | Decision log D-01…: what was decided and its status. Authoritative. |
| `open-questions.md` | Choices not yet made and which step needs them. |
| **product/** | |
| `product/scope.md` | Problem, MVP must-haves, out-of-scope list, acceptance flow. |
| `product/roadmap.md` | Phase 2 (evaluation → hybrid → rerank) and later features (collections, versioning, teams, analytics). |
| **architecture/** | |
| `architecture/overview.md` | Stack, process diagram, repo and backend module layout, provider interfaces. |
| `architecture/data-model.md` | MVP tables, constraints, indexes, delete actions, pgvector notes. |
| `architecture/target-data-model.md` | Future 11-entity model and the migration path to versioning. Post-MVP only. |
| **flows/** | |
| `flows/auth.md` | Register/login/logout, sessions, cookies, CSRF, rate limits, API contract. |
| `flows/upload-processing.md` | Upload validation, storage, queue, worker pipeline, idempotency, retries, sweeper. |
| `flows/rag-chat.md` | Retrieval SQL, prompt, SSE protocol, citation validation and snapshots, conversations API. |
| `flows/deletion.md` | Soft delete → cancel → cleanup → purge; citation behavior after deletion. |
| **conventions/** | |
| `conventions/backend.md` | Code organization, errors, validation, logging, raw SQL, migrations, imports. |
| `conventions/testing.md` | Test types, test database, what each area must test. |
| `conventions/security.md` | Security checklist for any sensitive change. |
| **plan/** | One file per MVP implementation step: scope, files, acceptance criteria, docs to read. |
| `plan/step-02-auth.md` … `plan/step-08-hardening.md` | |
| **runbooks/** | |
| `runbooks/debugging.md` | Known problems and fixes (Prisma, pgvector, Redis/BullMQ, Ollama, Gemini). |
