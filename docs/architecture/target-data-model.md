# Target data model (post-MVP)

**Read when:** implementing collections, versioning, teams or usage analytics. **Skip** for MVP work. **Owns:** the future 11-entity model and the MVP → versioning migration path.

## Entities

users · workspaces · workspace_members · collections · documents · document_versions · document_chunks · processing_jobs · conversations · messages · ai_usage_records (+ `sessions`, which carries over from the MVP unchanged).

```mermaid
erDiagram
    USERS ||--o{ WORKSPACES : creates
    USERS ||--o{ WORKSPACE_MEMBERS : joins
    WORKSPACES ||--o{ WORKSPACE_MEMBERS : has
    WORKSPACES ||--o{ COLLECTIONS : contains
    WORKSPACES ||--o{ DOCUMENTS : contains
    COLLECTIONS o|--o{ DOCUMENTS : organizes
    DOCUMENTS ||--o{ DOCUMENT_VERSIONS : has
    DOCUMENT_VERSIONS ||--o{ DOCUMENT_CHUNKS : contains
    DOCUMENT_VERSIONS ||--o{ PROCESSING_JOBS : processed_by
    WORKSPACES ||--o{ CONVERSATIONS : contains
    USERS ||--o{ CONVERSATIONS : starts
    CONVERSATIONS ||--o{ MESSAGES : contains
    WORKSPACES ||--o{ AI_USAGE_RECORDS : records
    USERS o|--o{ AI_USAGE_RECORDS : incurs
```

## Relationship rules

- A workspace's creator also gets a `workspace_members` row with role OWNER. `UNIQUE(workspace_id, user_id)`.
- Collection names unique per workspace (if adopted). A document has zero or one collection.
- A document may briefly have zero versions during first upload; once processed it has exactly one active version, which must belong to the same document (composite FK or transactional check; a plain FK is not enough).
- Chunks and processing jobs belong to a version. `UNIQUE(document_version_id, chunk_index)`.
- Conversation creators must be members of the workspace.
- `ai_usage_records.user_id` becomes null on user deletion; aggregate history is kept.

## Target delete actions

workspace_members → workspace/user CASCADE · collections.workspace_id CASCADE · collections.created_by SET NULL · documents.collection_id SET NULL · document_versions.document_id CASCADE · chunks/jobs → version CASCADE · ai_usage_records.workspace_id CASCADE, user_id SET NULL · workspaces.created_by RESTRICT until account deletion transfers or deletes workspaces. A version that is currently active must not be deleted independently. In a future team workspace, the creator leaving must not destroy the workspace.

## Migration path: MVP → versioning

1. Create one `document_versions` row per document (version 1) with its file metadata and storage key.
2. Set `documents.active_version_id` to it.
3. Add `document_version_id` to chunks and jobs; backfill from version 1.
4. Verify chunk counts, job history and storage references.
5. Switch reads and writes to version-aware services.
6. Drop the old `document_id` columns on chunks and jobs only after validation.

Keep existing files and embeddings; re-process only if the embedding model or chunking changes. A staged rollout may be needed depending on deployment.
