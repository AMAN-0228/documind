# MVP data model

**Read when:** writing queries, changing the schema, or reasoning about integrity. **Owns:** why tables and constraints look the way they do. Column-level truth is `apps/backend/prisma/schema.prisma` + migrations; if this doc disagrees, the code wins and this doc must be fixed.

## Tables

| Table | Purpose | Key points |
|---|---|---|
| `users` | Accounts | `email` unique and lower-case (DB check constraint); `password_hash` is argon2id |
| `sessions` | Login sessions (D-24) | `token_hash` = SHA-256 of the cookie token, unique; cascade on user delete |
| `workspaces` | One personal workspace per user (D-16) | `created_by` unique; FK RESTRICT (delete the workspace before the user) |
| `documents` | One uploaded file + its processing state | `storage_key` unique; `checksum` SHA-256; `processing_status`/`processing_error`; `embedding_model`/`embedding_dimensions` set when processed; `page_count` (PDF only); `deleted_at` soft delete |
| `document_chunks` | Chunk text + vector | `workspace_id` copied from the document; `page_start`/`page_end` nullable; `token_count`; `embedding vector(768)` |
| `processing_jobs` | Processing attempt history (D-15) | `id` doubles as the BullMQ job id (D-27); `attempts`, `error_message`, timestamps |
| `conversations` | Chat sessions | scoped to workspace + user |
| `messages` | Chat messages | `role` USER/ASSISTANT; `status` COMPLETED/FAILED (D-31); `citations` JSONB snapshots |

Enums: `ProcessingStatus` QUEUED, PROCESSING, COMPLETED, FAILED · `MessageRole` USER, ASSISTANT · `MessageStatus` COMPLETED, FAILED · `WorkspaceType` PERSONAL.

## Integrity rules enforced by the database

- `document_chunks (document_id, workspace_id)` → `documents (id, workspace_id)` composite FK: a chunk can't claim a different workspace than its document.
- `UNIQUE (document_id, chunk_index)` on chunks.
- `page_start IS NULL OR (page_start >= 1 AND page_end >= page_start)`.
- `users.email = lower(email)`.

## Delete actions

| FK | On delete |
|---|---|
| sessions.user_id → users | CASCADE |
| workspaces.created_by → users | RESTRICT |
| documents.workspace_id → workspaces | CASCADE |
| document_chunks → documents | CASCADE |
| processing_jobs.document_id → documents | CASCADE |
| conversations.workspace_id / user_id | CASCADE |
| messages.conversation_id → conversations | CASCADE |

Cascades only protect relational integrity at final purge. Deleting files and cancelling jobs is application work (see `flows/deletion.md`).

## Indexes

documents `(workspace_id, deleted_at)`, `(workspace_id, checksum)`, `(deleted_at)` (purge, migration `20261218081747`) · chunks `(workspace_id)`, HNSW `embedding vector_cosine_ops` · jobs `(document_id, created_at)`, `(status, created_at)` · conversations `(workspace_id, user_id, updated_at)` · messages `(conversation_id, created_at, id)` · sessions `(user_id)`, `(expires_at)`.

## pgvector notes

- Prisma maps `embedding` as `Unsupported("vector(768)")`: Prisma can't read or write it. Insert and query with `$executeRaw` / `$queryRaw` tagged templates; pass vectors as the text literal `'[0.1,0.2,...]'::vector`.
- Distance: cosine (`<=>`); similarity = `1 - distance`. The HNSW index uses `vector_cosine_ops`, so queries must use `<=>` to hit it.
- Filtered HNSW can return fewer than k rows. Retrieval sets `SET LOCAL hnsw.iterative_scan = strict_order` (pgvector ≥ 0.8; the default in pgvector 1.0) so it keeps scanning until k rows pass the filter (`flows/rag-chat.md`).
- Changing the embedding model or dimensions means a new migration **and** re-processing every document.

## Citation snapshot shape (`messages.citations`)

```json
[{ "label": "S1", "chunkId": "uuid", "documentId": "uuid", "documentTitle": "Annual report 2025",
   "pageStart": 12, "pageEnd": 12, "chunkIndex": 31, "excerpt": "first ~200 chars of the chunk" }]
```

A snapshot, not a foreign key: it survives document deletion (D-21). Never store full chunk text.
