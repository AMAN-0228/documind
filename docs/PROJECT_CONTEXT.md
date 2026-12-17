# DocuMind — Project Context & Product Specification

**Document purpose:** Single source of truth for product scope, architecture, data model, decisions, and current progress.  
**Last updated:** 17 December 2026  
**Project status:** MVP implementation started (Step 1: repository scaffold + database schema)  
**Audience:** Project owner, developers, and AI assistants (ChatGPT, Claude, etc.)  
**Canonical format:** Markdown (`.md`). This is the only maintained project-context file.  
**Repository destination (when repository is created):** `docs/PROJECT_CONTEXT.md`

> When continuing this project, read this document first. Treat the Decisions Log as authoritative. Do not silently expand MVP scope or reverse a recorded decision. If a new suggestion conflicts with a decision, explain the trade-off and ask before changing it.

## Contents

Use these links to jump directly to a project area.

1. [Product overview](#1-product-overview)
2. [Product scope and MVP requirements](#2-product-scope)
3. [Planned technology and architecture](#3-planned-technology-and-architecture)
4. [Main workflows](#4-main-workflows)
5. [Target product data model and ERD](#5-data-model--target-product-erd)
6. [MVP data model and migration boundary](#6-mvp-database-model-and-migration-boundary)
7. [Deletion and data-retention rules](#7-deletion-and-data-retention-rules)
8. [File storage strategy](#8-file-storage-strategy)
9. [AI and retrieval approach](#9-ai-and-retrieval-approach)
10. [Security and reliability requirements](#10-security-and-reliability-requirements)
11. [Decisions log](#11-decisions-log)
12. [Open decisions](#12-open-decisions)
13. [Current project stage and next steps](#13-current-project-stage-and-next-steps)

**Quick navigation for agents**
- Need to understand what we are building? Read Sections 1–2.
- Need the stack or architecture? Read Section 3.
- Need upload or RAG behavior? Read Section 4.
- Need the complete future data model? Read Section 5.
- Need MVP-only tables and migration implications? Read Section 6.
- Need deletion behavior? Read Section 7.
- Need the agreed decisions or unresolved questions? Read Sections 11–12.
- Need to know where development stands? Read Section 13.


---

## 1. Product overview

**DocuMind** is an AI-powered document intelligence application. Users upload documents, organize them, search their contents semantically, and ask questions in natural language. Answers should be grounded in retrieved document passages and show citations to the source document and page.

### Problem being solved

Information is often trapped in unstructured documents. Manually locating relevant passages is slow; keyword search can miss semantically related content; and a general-purpose LLM may produce unsupported answers when it does not have the relevant source material.

DocuMind's intended workflow is:

1. Upload a document.
2. Extract and normalize its text.
3. Split the text into chunks and generate embeddings.
4. Store chunks and vectors for retrieval.
5. Ask a question in a chat.
6. Retrieve relevant chunks from documents the user is allowed to access.
7. Generate an answer using the retrieved context.
8. Show citations identifying the source document and page.

The product should be useful as a real application and demonstrate practical full-stack/backend engineering, asynchronous processing, PostgreSQL/pgvector, and RAG.

---

## 2. Product scope

### MVP: must-have capabilities

1. User registration, login, and logout.
2. One personal workspace per user.
3. Upload PDF, DOCX, and TXT files.
4. Store original files on the local filesystem during development.
5. List and view uploaded document metadata and processing status.
6. Delete a document and its associated data safely.
7. Process uploads asynchronously using Redis and BullMQ.
8. Extract text and retain page metadata where the file format supports it.
9. Chunk extracted text.
10. Generate embeddings using one selected embedding model.
11. Store chunks and embeddings in PostgreSQL with pgvector.
12. Semantic search over the user's accessible documents.
13. Ask questions and receive RAG-based answers.
14. Cite source document and page for answer evidence.
15. Store conversation and message history.

### Explicitly out of MVP scope

- Collections and collection management.
- Document version history and restore.
- Organization workspaces and team collaboration.
- Workspace member management / advanced RBAC.
- Hybrid search, reranking, query rewriting, and advanced retrieval tuning.
- Advanced analytics, audit dashboards, and detailed AI usage reporting.
- Multiple storage providers in the running product (local storage is enough for MVP).
- Multiple LLM or embedding providers with automatic fallback.
- OCR for every possible scanned document type unless needed to make the supported upload flow viable.

These are possible later enhancements, not MVP acceptance criteria.

### Phase 2 roadmap (after MVP acceptance, in this order)

Phase 2 exists because the project's portfolio value depends on *measured* retrieval quality, not only on a working chat. Each step is measured against the previous one using the same evaluation set.

1. **Evaluation harness.** 40–50 questions over 4–5 public PDFs with the expected document and page marked, plus ~10 questions the documents cannot answer. Metrics: Recall@5, MRR, answer correctness (LLM judge plus manual spot-check), citation accuracy, and refusal rate on unanswerable questions. Results are stored and published in the README.
2. **Hybrid search.** PostgreSQL full-text search (`tsvector`) combined with vector search using Reciprocal Rank Fusion. Re-run the evaluation.
3. **Reranking.** Rerank the merged candidates; re-run the evaluation.
4. **Query rewriting** for follow-up questions, if the evaluation shows follow-up retrieval is weak.
5. **Deployment hardening:** hosted demo with preloaded public documents, per-user quotas, R2 storage.

Collections, versioning, collaboration, and usage analytics remain later enhancements after Phase 2.

### MVP acceptance flow

A user should be able to register, upload a supported document, see it move through processing states, wait for processing to complete, open a chat, ask a question answerable from the document, receive an evidence-grounded answer with citations, and later reopen the conversation.

The MVP is not complete merely because upload or chat works independently. The complete upload-to-cited-answer path must work.

---

## 3. Planned technology and architecture

### Current stack (decided)

| Area | Choice | Notes |
|---|---|---|
| Frontend | Next.js (App Router), React, TypeScript, Tailwind | Web application. Proxies `/api/*` to Express so the session cookie stays same-site (D-25). |
| Backend | Node.js, Express, TypeScript | REST API + SSE |
| Validation | zod | Request bodies and environment variables |
| Database | PostgreSQL 16 + pgvector | Relational data and vector search |
| ORM | Prisma | `vector` column is `Unsupported(...)` in Prisma; all vector reads/writes and the vector index use raw SQL |
| Queue | Redis + BullMQ | Asynchronous document processing |
| Worker | Separate Node.js process | Same backend codebase, different entrypoint |
| File storage | Local filesystem for MVP | Behind a small `StorageProvider` interface (put / get / delete) |
| Embeddings (development) | Ollama `embeddinggemma` (768 dimensions) | Runs on the developer's machine (D-22) |
| Embeddings (hosted demo) | Gemini `gemini-embedding-001` with `outputDimensionality = 768` | Separate production database, indexed only by this model (D-22). Free-tier limits are low (check current quota); demo documents are indexed once. |
| LLM | Gemini API (exact model chosen at the chat step) | Free-tier limits and data terms must be verified (Section 9) |
| Auth | httpOnly cookie sessions stored in PostgreSQL, argon2id password hashes | (D-24) |
| Streaming | Server-Sent Events (SSE) | Answer tokens, then one final validated-citations event (D-29) |
| Logging | pino (structured JSON) | Never log file contents or secrets |
| Testing / CI | Vitest, GitHub Actions | Unit tests for chunking, citation validation, authorization; integration tests for processing idempotency |
| Package manager | pnpm workspaces | |
| Local infrastructure | Docker Compose | PostgreSQL/pgvector and Redis. Ollama runs natively on the Mac (not in Docker) for Apple-silicon performance. |

This is a modular monolith, not a microservices architecture. The API and worker run as separate processes while sharing one backend codebase and domain modules.

### High-level architecture

```text
                    ┌──────────────────────────────┐
                    │  Next.js frontend            │
                    │  (proxies /api/* → Express)  │
                    └──────────────┬───────────────┘
                                   │ HTTP / REST / SSE (same-site cookie)
                    ┌──────────────▼───────────────┐
                    │  Express API                 │
                    │  auth · documents · chat     │──── embed question ──► Embedding provider
                    │                              │──── generate answer ─► Gemini (LLM)
                    └──┬──────────┬──────────┬─────┘
          read/write   │          │ enqueue  │ save upload
                       ▼          ▼          ▼
               ┌────────────┐ ┌────────┐ ┌──────────────┐
               │ PostgreSQL │ │ Redis /│ │ Local file   │
               │ + pgvector │ │ BullMQ │ │ storage      │
               └─────▲──────┘ └───┬────┘ └──────▲───────┘
                     │            │ job         │ read file
                     │      ┌─────▼─────────────┴──┐
                     └──────│  Worker process      │──── embed chunks ──► Embedding provider
             chunks, status │  extract · chunk ·   │
                            │  embed · store       │
                            └──────────────────────┘
```

- **Generation happens only in the API** (chat request path). The worker never calls the LLM in MVP.
- **Both API and worker call the embedding provider:** the worker for chunks, the API for each question. Both must use the same model (D-22).
- A periodic **sweeper** (inside the worker process) re-enqueues documents stuck in `QUEUED` and purges soft-deleted documents (D-27, Section 7).

### Suggested repository layout (initial guide, not a rigid requirement)

```text
documind/
├── apps/
│   ├── web/                  # Next.js frontend
│   └── backend/              # Express API + worker entrypoints
├── packages/
│   └── shared-types/         # Shared types if genuinely needed
├── docker/
├── docker-compose.yml
├── package.json
└── pnpm-workspace.yaml
```

Inside the backend, organize by domain (auth, workspaces, documents, processing, search, chat) and infrastructure (database, queue, storage, AI providers). Avoid creating empty abstractions or modules before they are useful.

---

## 4. Main workflows

### 4.1 MVP document upload and processing

1. Browser sends a file to the Express API.
2. API authenticates the user and verifies workspace access.
3. API validates file size, extension, MIME type, and file signature where practical.
4. Original file is stored through the storage abstraction.
5. A document metadata record is created with initial status `QUEUED`.
6. A BullMQ job is enqueued.
7. Worker reads the stored file.
8. Worker extracts text and page metadata.
9. Text is normalized and chunked.
10. Embeddings are generated using the selected embedding model.
11. Chunks and vectors are stored in PostgreSQL/pgvector.
12. Document status becomes `COMPLETED`; failures are recorded as `FAILED` with a useful error.

Processing must not run synchronously inside the upload request. The worker should be safe to retry and should not create duplicate chunks on repeated attempts. The API/database/queue boundary needs a recovery strategy for cases where a file or database record is created but queue submission fails.

**MVP processing statuses:** `QUEUED`, `PROCESSING`, `COMPLETED`, `FAILED`. Add more only when a real workflow requires them.

#### Processing rules (decided)

- **Source of truth (D-26):** `documents.processing_status` is what users and retrieval see. `processing_jobs` is the attempt history. Both are updated in the same database transaction whenever a job changes state.
- **Enqueue recovery (D-27):** the upload request creates the document and its `processing_jobs` row (`QUEUED`) in one transaction, then enqueues a BullMQ job whose `jobId` equals the `processing_jobs.id`, so the same attempt can never be enqueued twice. If enqueueing fails, the request still succeeds and the sweeper re-enqueues any `QUEUED` job older than a threshold (default 2 minutes).
- **Idempotent writes (D-28):** the worker extracts, chunks and embeds everything in memory first. It then opens one transaction that (1) re-checks the document still exists and `deleted_at` is null, (2) deletes existing chunks for the document, (3) inserts all new chunks, (4) sets status `COMPLETED`. A retry therefore replaces chunks instead of duplicating them, and a document deleted mid-processing never gets chunks.
- **Retries:** BullMQ retries transient failures (e.g., embedding service unavailable) with exponential backoff, maximum 3 attempts. Permanent failures (unsupported or corrupt file, no extractable text) fail immediately with a user-readable `processing_error`.
- **No text layer:** a PDF that yields no extractable text (typically scanned) fails with "No extractable text found. Scanned documents are not supported yet." OCR stays out of MVP.
- **Page metadata by format (D-30):** PDF chunks carry `page_start` / `page_end` (a chunk may span two pages). DOCX and TXT have no reliable pages, so page fields are null and citations show the chunk's position (e.g., "section 4 of 12") instead.
- **Duplicate uploads:** the SHA-256 checksum is stored. MVP allows duplicates within a workspace but the API returns a `duplicateOf` hint; rejection can be added later.

### 4.2 MVP RAG question-answering

1. User submits a question in a conversation.
2. API authenticates the user and verifies access to the workspace/conversation.
3. The question is embedded using the same embedding model used for document chunks.
4. pgvector retrieves relevant chunks, restricted to documents the user is authorized to access.
5. Retrieved context includes chunk identity, document identity/name, and page metadata.
6. The LLM receives the question and retrieved context with instructions to answer only from evidence and to say when evidence is insufficient.
7. The API validates that cited chunk IDs belong to the retrieved context; the model must not be allowed to invent arbitrary citation IDs.
8. Question, answer, and citations are persisted.
9. Answer and citations are returned to the frontend (optionally streamed with SSE).

#### Question-answering rules (decided)

- **Retrieval scope (resolves open decision 9):** MVP searches all non-deleted, `COMPLETED` documents in the user's workspace. Narrowing to selected documents is a later enhancement.
- **Filtering:** `document_chunks` stores `workspace_id` (copied from the document) so the vector query filters by workspace directly, and joins `documents` to exclude soft-deleted ones. At MVP data sizes an exact (non-index) scan is acceptable; the HNSW index exists for growth. If filtered HNSW results return fewer than k rows, enable pgvector iterative index scans.
- **Retrieval parameters (initial, tuned in Phase 2):** top-k = 6 chunks, cosine distance, max ~4,000 tokens of context.
- **Citation labels (D-29):** the model sees sources labeled `[S1]…[S6]`, never database UUIDs. The server maps labels to chunk IDs, drops any label that was not supplied, and saves citation snapshots only for valid labels.
- **Streaming (resolves open decision 6):** answers stream over SSE from the first release. Event order: `token` events → one `citations` event (validated) → `done`. On failure, an `error` event is sent.
- **Message persistence (D-31):** the user message is saved immediately. The assistant message is saved with status `COMPLETED` when streaming finishes, or `FAILED` (with partial content) if generation fails or the client disconnects.
- **Follow-up questions:** MVP embeds the raw question (no query rewriting) and includes the last 6 messages in the prompt. Weak retrieval for vague follow-ups ("what about the second one?") is a known MVP limitation, measured in Phase 2.
- **Prompt-injection guard:** document text is placed inside clearly delimited source blocks; the system prompt states that source content is data, not instructions. The model has no tools in MVP, which limits the impact of injected instructions.
- **Rate limits:** a Gemini 429 response is surfaced to the user as "The AI service is busy, try again shortly"; it is not retried silently during a live chat.

Retrieval authorization must be enforced by backend/database queries, not by frontend filters. Extracted document text is untrusted input; prompts and processing must account for prompt-injection attempts inside documents. RAG reduces unsupported answers but cannot guarantee that hallucinations never occur.

### 4.3 Future document versioning workflow

When versioning is introduced:

- A document remains the stable logical identity.
- Each upload/replacement creates a new immutable document version.
- Each version has its own file metadata/storage reference, processing status, and extracted chunks.
- The document points to its active version.
- Search uses active-version chunks by default.
- Historical versions remain available for inspection/restoration.
- Restoring an older version creates a new version based on that historical content; it does not move the active pointer backwards or erase history.

A version-aware processing pipeline will process a specific `document_version`, rather than assuming a document has only one file.

### 4.4 Future collections workflow

Collections are organizational containers within a workspace. Later, a document may optionally belong to a collection. Moving a document between collections changes its collection association; it does not change the file contents, create a new version, or trigger reprocessing.

Collections and versioning are independent features.

---

## 5. Data model — target product ERD

This is the **target product model**, not the set of tables that must all be implemented in the MVP. It contains the planned 11 entities. The MVP subset is shown separately in Section 6.

### Target entities (11)

1. `users` — account identity and authentication.
2. `workspaces` — personal or organization-level working space.
3. `workspace_members` — user membership and role within a workspace.
4. `collections` — optional document organization within a workspace (later feature).
5. `documents` — stable logical document identity.
6. `document_versions` — immutable uploaded file versions.
7. `document_chunks` — extracted text chunks and embeddings for a specific version.
8. `processing_jobs` — durable application-level processing attempt/status/error records.
9. `conversations` — chat sessions scoped to a workspace and user.
10. `messages` — user and assistant messages, with citations.
11. `ai_usage_records` — provider/model usage metadata for later reporting and cost visibility.

### Target ER diagram

```mermaid
erDiagram
    USERS ||--o{ WORKSPACES : creates
    USERS ||--o{ WORKSPACE_MEMBERS : joins
    WORKSPACES ||--o{ WORKSPACE_MEMBERS : has
    WORKSPACES ||--o{ COLLECTIONS : contains
    USERS ||--o{ COLLECTIONS : creates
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

    USERS {
        uuid id PK
        string email UK
        string password_hash
        string name
        datetime created_at
        datetime updated_at
    }

    WORKSPACES {
        uuid id PK
        string name
        string type
        uuid created_by FK
        datetime created_at
        datetime updated_at
    }

    WORKSPACE_MEMBERS {
        uuid id PK
        uuid workspace_id FK
        uuid user_id FK
        string role
        datetime joined_at
    }

    COLLECTIONS {
        uuid id PK
        uuid workspace_id FK
        string name
        uuid created_by FK
        datetime created_at
        datetime updated_at
    }

    DOCUMENTS {
        uuid id PK
        uuid workspace_id FK
        uuid collection_id FK
        uuid active_version_id FK
        string title
        datetime created_at
        datetime updated_at
        datetime deleted_at
    }

    DOCUMENT_VERSIONS {
        uuid id PK
        uuid document_id FK
        int version_number
        string storage_key
        string original_file_name
        string mime_type
        bigint file_size
        string checksum
        string processing_status
        datetime created_at
    }

    DOCUMENT_CHUNKS {
        uuid id PK
        uuid document_version_id FK
        int chunk_index
        text content
        int page_number
        vector embedding
        datetime created_at
    }

    PROCESSING_JOBS {
        uuid id PK
        uuid document_version_id FK
        string queue_job_id
        string status
        int attempts
        text error_message
        datetime started_at
        datetime completed_at
        datetime created_at
    }

    CONVERSATIONS {
        uuid id PK
        uuid workspace_id FK
        uuid user_id FK
        string title
        datetime created_at
        datetime updated_at
    }

    MESSAGES {
        uuid id PK
        uuid conversation_id FK
        string role
        text content
        json citations
        datetime created_at
    }

    AI_USAGE_RECORDS {
        uuid id PK
        uuid workspace_id FK
        uuid user_id FK
        string provider
        string model
        int input_tokens
        int output_tokens
        datetime created_at
    }
```

### Relationship rules

- **User → Workspaces:** one user may create multiple workspaces in the target product. MVP restricts each user to one personal workspace. A workspace's creator is not automatically its only member; the owner should also have a `workspace_members` row with role `OWNER`.
- **Workspace → Members:** a workspace has zero or more memberships. Enforce `UNIQUE(workspace_id, user_id)`.
- **Workspace → Collections:** a collection belongs to exactly one workspace. Collection names should be unique within a workspace if we choose that product rule.
- **Workspace → Documents:** every document belongs to exactly one workspace.
- **Collection → Documents:** a document may belong to zero or one collection. A collection may contain many documents. A document without a collection remains valid.
- **Document → Versions:** a logical document may have one or more versions over its lifetime. During initial upload it may temporarily have zero versions until the first version record is created.
- **Document → Active Version:** a document may have zero or one active version while processing, and exactly one active version once it has a successfully processed version. The active version must belong to the same document. Enforce this with a composite foreign key where practical, or validate it transactionally in the document-version service.
- **Version → Chunks:** chunks belong to exactly one document version. Enforce `UNIQUE(document_version_id, chunk_index)`.
- **Version → Processing Jobs:** a version can have multiple processing attempts over time. Each job record belongs to exactly one version. BullMQ is the execution queue; `processing_jobs` is the durable application history.
- **Workspace/User → Conversations:** every conversation belongs to one workspace and is created by one user. The user must be a member of that workspace. Enforce this in application authorization and, where practical, with database constraints.
- **Conversation → Messages:** a conversation contains ordered messages. Store role, content, timestamps, and validated citations.
- **Workspace/User → AI Usage:** usage records belong to a workspace. `user_id` may become null if the account is deleted but aggregate usage history is retained.

### Important constraints and indexes

- `users.email`: unique; normalize consistently before uniqueness checks.
- `workspace_members`: unique `(workspace_id, user_id)`; index `(user_id, workspace_id)` for workspace lookup.
- `collections`: unique `(workspace_id, name)` if collection names are unique per workspace.
- `documents`: index `(workspace_id, deleted_at)`; index `collection_id` when collections are introduced.
- `document_versions`: unique `(document_id, version_number)`; index `(document_id, created_at)`.
- `documents.active_version_id`: must reference a version belonging to that same document. Do not rely on a plain FK alone for this invariant.
- `document_chunks`: unique `(document_version_id, chunk_index)`; index `document_version_id`; add the pgvector index selected for the chosen distance metric and data size.
- `processing_jobs`: index `(document_version_id, created_at)` and `(status, created_at)` for job monitoring.
- `conversations`: index `(workspace_id, user_id, updated_at)`.
- `messages`: index `(conversation_id, created_at)`.
- `ai_usage_records`: index `(workspace_id, created_at)` and `(user_id, created_at)`.

### Data-model notes

- `documents` is the stable logical identity; it should not store the original file bytes.
- `document_versions` holds file-specific metadata and storage key. A version should be immutable after creation, apart from processing state/metadata needed to complete ingestion.
- `document_chunks` belongs to a version, not directly to the logical document.
- Search should use chunks belonging to the active version by default. Historical-version search can be added as an explicit feature later.
- `messages.citations` should be JSONB containing validated source snapshots (for example: chunk ID, document ID, version ID, displayed document name, page number, and a short supporting excerpt). It should not be treated as a live foreign-key relationship.
- When versioning arrives, the MVP chunk changes (`page_start`/`page_end`, `workspace_id`, `token_count`) and the `sessions` table carry over to the target model unchanged.
- Vector dimension and index configuration must be chosen after the exact embedding model is selected. The same model/version and dimensions must be used for both document and query embeddings.

---

## 6. MVP database model and migration boundary

The MVP deliberately does **not** implement all 11 target entities. This means later feature work will require real database migrations and some application-flow changes. That is expected and should be planned, not hidden.

### MVP tables

| MVP table | Purpose |
|---|---|
| `users` | User account |
| `workspaces` | One personal workspace per user |
| `documents` | Logical document plus its single current uploaded file metadata |
| `document_chunks` | Chunks and embeddings for the single current file |
| `processing_jobs` | Processing job records linked to the MVP document |
| `conversations` | User's chat sessions |
| `messages` | Questions, answers, citations, and message status |
| `sessions` | Login sessions for cookie-based auth (D-24); added after the original planning |

Exact columns, types, constraints and indexes live in `apps/backend/prisma/schema.prisma` and its migrations. The ERD below is a summary; if they disagree, the schema is authoritative and this document must be updated.

### MVP ER diagram

```mermaid
erDiagram
    USERS ||--|| WORKSPACES : owns
    WORKSPACES ||--o{ DOCUMENTS : contains
    DOCUMENTS ||--o{ DOCUMENT_CHUNKS : contains
    DOCUMENTS ||--o{ PROCESSING_JOBS : has_attempts
    WORKSPACES ||--o{ CONVERSATIONS : contains
    USERS ||--o{ CONVERSATIONS : creates
    CONVERSATIONS ||--o{ MESSAGES : contains
    USERS ||--o{ SESSIONS : has
    WORKSPACES ||--o{ DOCUMENT_CHUNKS : scopes

    USERS {
        uuid id PK
        string email UK
        string password_hash
        string name
        datetime created_at
        datetime updated_at
    }

    WORKSPACES {
        uuid id PK
        uuid created_by FK
        string name
        string type
        datetime created_at
    }

    DOCUMENTS {
        uuid id PK
        uuid workspace_id FK
        string title
        string storage_key
        string original_file_name
        string mime_type
        bigint file_size
        string checksum
        string processing_status
        text processing_error
        string embedding_model
        int embedding_dimensions
        int page_count
        datetime created_at
        datetime updated_at
        datetime deleted_at
    }

    DOCUMENT_CHUNKS {
        uuid id PK
        uuid document_id FK
        uuid workspace_id FK
        int chunk_index
        text content
        int page_start
        int page_end
        int token_count
        vector embedding
        datetime created_at
    }

    PROCESSING_JOBS {
        uuid id PK
        uuid document_id FK
        string queue_job_id
        string status
        int attempts
        text error_message
        datetime started_at
        datetime completed_at
        datetime created_at
    }

    CONVERSATIONS {
        uuid id PK
        uuid workspace_id FK
        uuid user_id FK
        string title
        datetime created_at
        datetime updated_at
    }

    MESSAGES {
        uuid id PK
        uuid conversation_id FK
        string role
        text content
        string status
        json citations
        datetime created_at
    }

    SESSIONS {
        uuid id PK
        uuid user_id FK
        string token_hash UK
        datetime expires_at
        datetime last_seen_at
        datetime created_at
    }
```

### MVP-specific relationship and constraints

- `users` to `workspaces` is one-to-one for MVP: enforce a unique `workspaces.created_by`.
- Every document belongs to one workspace.
- Each MVP document represents one current uploaded file. There is no version table and no version history.
- Chunks and processing attempts reference `document_id` directly in MVP. This will change to `document_version_id` when versioning is introduced.
- Each chunk has a unique `(document_id, chunk_index)` pair.
- A conversation belongs to a workspace and a user. Validate that the user owns/has access to that workspace.
- Messages belong to one conversation and are ordered by `created_at` (use a stable secondary key such as `id` when timestamps tie).
- Use the same citations snapshot approach as the target model.
- `document_chunks.workspace_id` must equal its document's `workspace_id`; it is set by the worker from the document row, never from request input.
- `documents.embedding_model` / `embedding_dimensions` record which model indexed the document. Retrieval only compares against chunks whose model matches the currently configured model; a model change requires re-processing.
- `sessions.token_hash` stores a SHA-256 hash of the random session token; the raw token exists only in the cookie. Sessions cascade on user deletion.
- Workspace creation happens in the same transaction as user registration.

### What changes when deferred features arrive?

| Later feature | Database change | Application flow likely to change |
|---|---|---|
| Collections | Add `collections`; add nullable `documents.collection_id` | Document listing/filtering, collection CRUD, move action, optional collection filters in retrieval |
| Document versioning | Add `document_versions`; move file metadata/status to versions; add `documents.active_version_id`; migrate chunks and jobs to version foreign keys | Upload/replacement, processing, retries, search filtering, citations, deletion, restore/history UI |
| Workspace collaboration | Add/use `workspace_members` and role policies | Authorization, invitations, workspace switching, document/chat access |
| AI usage analytics | Add `ai_usage_records` | Instrument model calls and reporting |

**Important:** Adding a future table to a diagram does not eliminate future code changes. The MVP schema and workflows will be simpler. When deferred features are added, use explicit migrations and update services, API contracts, workers, queries, and UI. Do not build speculative abstractions solely to avoid all future changes.

### Migration path to document versioning

When versioning is introduced, migrate each existing MVP document as follows:

1. Create one `document_versions` row for each existing document.
2. Copy its current file metadata and storage key into that version row as Version 1.
3. Set `documents.active_version_id` to that new Version 1 row.
4. Add `document_version_id` to chunks and processing jobs and backfill it from the document's Version 1.
5. Verify chunk counts, job history, and storage references.
6. Switch application reads/writes to version-aware services.
7. Remove the old direct `document_id` relationship from chunks/jobs only after validation and deployment safety checks.

The exact migration may require a staged rollout depending on deployment strategy. Preserve existing files and embeddings; do not reprocess all documents unless the embedding model or chunking configuration also changes.

---

## 7. Deletion and data-retention rules

Deletion spans PostgreSQL, Redis/BullMQ, and the filesystem/object store. A relational `ON DELETE CASCADE` cannot remove a physical file or reliably cancel an in-flight worker. Therefore, application-level deletion orchestration is required.

### Recommended behavior

**MVP document deletion: logical delete first, then asynchronous cleanup.**

1. Mark the document as deleted (`deleted_at` set) in a database transaction.
2. Immediately exclude it from document lists, semantic retrieval, and new chat context.
3. Cancel/remove queued BullMQ work where possible. A running worker must re-check that the document is not deleted before writing chunks or marking processing complete.
4. Enqueue or run cleanup to delete the stored file and remove chunks and processing-job rows.
5. Retry cleanup safely if filesystem or database operations fail.
6. Once cleanup succeeds, permanently delete the document row.

This avoids exposing a document after the user has asked to delete it and avoids relying on an unsafe assumption that a database cascade also deletes files. The MVP does not need a user-facing recycle bin or a long retention period. The exact delay before physical purge is an operational setting to decide during implementation.

### Target deletion matrix

| Record being deleted | Recommended relational behavior | Additional application behavior |
|---|---|---|
| User | `workspace_members.user_id` cascades; `conversations.user_id` cascades; `ai_usage_records.user_id` becomes null | For a personal workspace, clean up its data/files before deleting the workspace and user. In a future organization workspace, transfer ownership or remove membership; do not automatically destroy an organization workspace because its creator leaves. |
| Workspace | Cascade memberships, collections, documents, conversations, and workspace-scoped usage records | Cancel queued/running jobs; remove all associated stored files; perform cleanup before final database purge. |
| Workspace member | Delete the membership row | Revoke access immediately. Do not delete workspace documents or conversations merely because a member leaves. |
| Collection | `documents.collection_id` becomes null | Documents remain in the workspace and remain searchable. Collection deletion must not delete files or trigger reprocessing. |
| Document (logical record) | On final purge, cascade versions; in MVP, cascade chunks and processing jobs | First hide it from search/listing, cancel processing, and delete physical files. Preserve existing conversation messages and citation snapshots. |
| Document version | Chunks and processing-job rows cascade from the version | A version referenced as the active version should not be independently deleted. If a version is purged, clear/update the active-version reference in the same controlled transaction. |
| Document chunk | Cascade when its parent version/document is purged | No independent user-facing deletion is needed in MVP. |
| Processing job | Cascade when its parent document/version is purged | Also remove/cancel the corresponding BullMQ job when possible. A worker must tolerate the DB record disappearing or the parent being deleted. |
| Conversation | Messages cascade | Deleting a conversation removes its chat history. |
| Message | No children in this model | Deleting a message does not affect source documents or processing data. |
| AI usage record | Cascade with workspace; user reference becomes null | Retention/reporting policy can be refined when usage analytics are implemented. |

### Citation behavior after source deletion

Citations are stored as a **snapshot** inside the assistant message, not as a hard dependency on a chunk row. A citation should include enough display metadata (document title at answer time, page number, and a short excerpt/source identifier) to explain what supported the answer.

If the source document is later deleted:
- Keep the historical conversation and assistant answer.
- Display the citation as pointing to a deleted/unavailable source.
- Do not imply the deleted file can still be opened.
- Do not retain full document contents in citation JSON just to preserve a link.

### Foreign-key deletion actions to use

Use these as the intended target defaults, then implement and test them explicitly in migrations:

- `workspace_members.workspace_id` → workspace: `ON DELETE CASCADE`.
- `workspace_members.user_id` → user: `ON DELETE CASCADE`.
- `collections.workspace_id` → workspace: `ON DELETE CASCADE`.
- `collections.created_by` → user: `ON DELETE SET NULL` (creator attribution is optional after creation).
- `documents.workspace_id` → workspace: `ON DELETE CASCADE` at final purge.
- `documents.collection_id` → collection: `ON DELETE SET NULL`.
- `document_versions.document_id` → document: `ON DELETE CASCADE`.
- `document_chunks.document_version_id` → version: `ON DELETE CASCADE`.
- `processing_jobs.document_version_id` → version: `ON DELETE CASCADE`.
- `conversations.workspace_id` → workspace: `ON DELETE CASCADE`.
- `conversations.user_id` → user: `ON DELETE CASCADE`.
- `messages.conversation_id` → conversation: `ON DELETE CASCADE`.
- `ai_usage_records.workspace_id` → workspace: `ON DELETE CASCADE`.
- `ai_usage_records.user_id` → user: `ON DELETE SET NULL`.
- `workspaces.created_by` → user: `ON DELETE RESTRICT` until the account-deletion workflow has deleted personal workspaces or transferred ownership.

For MVP, the direct `document_chunks.document_id` and `processing_jobs.document_id` relationships use `ON DELETE CASCADE` at final document purge.

**Do not run a direct SQL cascade as the entire deletion implementation.** The service must coordinate queue cancellation, physical-file cleanup, and database cleanup. The soft-delete/purge flow is the application-level safety mechanism; foreign-key actions protect relational integrity during final purge.

---

## 8. File storage strategy

- MVP development: local filesystem.
- Future cloud storage candidate: Cloudflare R2.
- PostgreSQL stores file metadata, not the original file bytes.
- Store a stable storage key in the database, not an absolute machine-specific path.
- Example future-compatible key: `workspaces/{workspaceId}/documents/{documentId}/...`.
- Keep storage operations behind a small interface (upload/read/delete; signed URL only when needed).
- Do not implement multiple storage adapters in MVP.
- Use private storage, authorization checks, file-size/type validation, and safe deletion.
- A checksum can help detect duplicate uploads and verify file integrity.

---

## 9. AI and retrieval approach

### Cost-conscious initial approach

- Embeddings in development: Ollama `embeddinggemma`, 768 dimensions, running natively on the developer's Mac.
- Embeddings in the hosted demo: Gemini `gemini-embedding-001` with `outputDimensionality: 768`, in a separate production database (D-22). Both produce 768-dimensional vectors, so the schema is identical, but **the two models' vectors are not comparable and must never be mixed in one database.**
- Use task-appropriate inputs: document vs. query task types/prefixes as each model recommends (e.g., Gemini `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`; embeddinggemma's documented prompts).
- Generation: Gemini API initially, subject to current quota and policy.
- Avoid requiring a paid hosted vector database; use PostgreSQL + pgvector.
- Keep provider-specific calls behind small interfaces so model/provider changes do not spread throughout business logic.
- Do not add automatic multi-provider fallback until there is a demonstrated need.

### Retrieval principles

- Use the same embedding model for indexed document chunks and user questions.
- Persist model identity/version and vector dimensions as part of the indexing configuration/metadata.
- Filter retrieval by workspace and authorization constraints.
- Return source identifiers and page metadata with retrieved chunks.
- Validate citations against the actual retrieved result set.
- If evidence is insufficient, the assistant should say so rather than inventing an answer.

**Gemini free-tier data terms:** Google's free-tier terms have allowed submitted content to be used to improve its products. Verify the current terms before any non-public user content is sent. Until then, the hosted demo uses preloaded public documents only, and user uploads on the demo are disabled or clearly warned.

Do not upload confidential employer/customer documents to third-party AI services. Use public or synthetic sample documents while developing and verify provider data policies before sending real user data.

---

## 10. Security and reliability requirements

- Hash passwords with a suitable password-hashing algorithm; never store plaintext passwords.
- Authenticate every protected API request.
- Enforce workspace/document authorization in backend services and queries.
- Validate file size, extension, MIME type, and file signature where practical.
- Store uploads outside the public web root.
- Treat extracted document text as untrusted content; guard against prompt injection.
- Make processing idempotent; retries must not duplicate chunks.
- Record actionable processing errors without leaking secrets or sensitive file contents.
- Coordinate deletion of database records, vectors, queue jobs, and stored files.
- Keep secrets in environment variables; do not commit API keys.
- Use transactions for related database state changes where appropriate.
- Queue-submission recovery: deterministic job IDs plus the sweeper (D-27).
- Session cookies: `httpOnly`, `SameSite=Lax`, `Secure` in production, 7-day sliding expiry. State-changing routes reject requests whose `Origin` header does not match the app (CSRF defence in addition to SameSite).
- Upload limits (initial): 20 MB per file; PDF, DOCX and TXT only, checked by extension, MIME type and file signature; 50 documents per user. Values live in configuration.
- Rate-limit auth endpoints (login/register) to slow down password guessing.

### Engineering practices

- Tests: unit tests for chunking, citation validation, and authorization helpers; integration tests (real PostgreSQL) for processing idempotency and deletion.
- CI: GitHub Actions runs lint, typecheck, and tests on every push.
- Sample documents: public PDFs only (e.g., government circulars, published annual reports, research papers), kept in `samples/`.
- README with demo link, screenshots, architecture diagram, setup instructions, and a "design decisions and trade-offs" section. Phase 2 adds the evaluation results table.

---

## 11. Decisions log

| ID | Decision | Status |
|---|---|---|
| D-01 | Build DocuMind as an AI document intelligence/RAG application | Confirmed |
| D-02 | MVP is focused on upload → processing → semantic retrieval → cited Q&A → chat history | Confirmed |
| D-03 | Use a modular monolith, with API and worker as separate processes in one backend codebase | Confirmed |
| D-04 | Frontend Next.js/React/TypeScript; backend Express/Node.js/TypeScript | Confirmed |
| D-05 | PostgreSQL + pgvector; Prisma with raw SQL where needed | Confirmed |
| D-06 | Redis + BullMQ for background processing | Confirmed |
| D-07 | Local filesystem for MVP; Cloudflare R2 is a later cloud-storage candidate | Confirmed direction |
| D-08 | Ollama for local embeddings | Superseded in detail by D-22 |
| D-09 | Gemini as initial generation provider; verify current free-tier limits and policy | Direction confirmed; exact model open |
| D-10 | No collections in MVP; add collections later | Confirmed |
| D-11 | No document versioning in MVP; later support version history and restore | Confirmed |
| D-12 | Restoring a historical version creates a new version; it does not erase or rewind history | Confirmed |
| D-13 | Search defaults to the active version once versioning exists | Confirmed |
| D-14 | Collection moves later update collection association only; they do not create versions or trigger reprocessing | Confirmed design |
| D-15 | Keep a dedicated processing-job record in the target model; BullMQ handles execution | Confirmed direction |
| D-16 | One personal workspace per user in MVP; team collaboration later | Confirmed direction |
| D-17 | Use SSE for answer streaming | Confirmed; streaming included from first release |
| D-18 | Maintain one canonical Markdown project-context document with a navigable contents section | Confirmed |
| D-19 | Document deletion first hides the document from retrieval/listing, then asynchronously cleans up files and dependent records | Recommended design; validate during implementation |
| D-20 | Deleting a collection later leaves its documents in the workspace by setting `collection_id` to null | Confirmed design |
| D-21 | Conversation messages and citation snapshots remain when a source document is deleted; the source is shown as unavailable | Recommended design |
| D-22 | Embeddings: Ollama `embeddinggemma` (768-dim) in development; Gemini `gemini-embedding-001` at 768 dims for the hosted demo in a separate database; model recorded per document; never mixed | Confirmed (17 Dec 2026) |
| D-23 | Evaluation harness, hybrid search and reranking are Phase 2, in that order, each measured with the same evaluation set | Confirmed |
| D-24 | Auth: httpOnly cookie sessions stored in PostgreSQL (`sessions` table, hashed tokens), argon2id password hashing, implemented in Express | Confirmed (17 Dec 2026) |
| D-25 | Next.js proxies `/api/*` to Express so cookies are same-site | Confirmed |
| D-26 | `documents.processing_status` is the user-facing source of truth; `processing_jobs` is attempt history; both updated in one transaction | Confirmed |
| D-27 | Enqueue recovery: BullMQ `jobId` = `processing_jobs.id`, plus a sweeper that re-enqueues stale `QUEUED` jobs | Confirmed |
| D-28 | Worker computes everything first, then replaces chunks and completes the document in one transaction after re-checking deletion | Confirmed |
| D-29 | The LLM sees source labels `[S1]…`; the server maps and validates them; SSE sends tokens, then one validated `citations` event | Confirmed |
| D-30 | Chunks store `page_start`/`page_end` (nullable for DOCX/TXT) and `workspace_id` for filtering | Confirmed |
| D-31 | Messages have a `status` (`COMPLETED`/`FAILED`); failed generations are kept with partial content | Confirmed |
| D-32 | Code repository lives at `~/Documents/documind` on the developer's Mac | Confirmed |

---

## 12. Open decisions

These decisions must be made before the relevant implementation step. Do not invent answers.

**Resolved on 17 Dec 2026:** embedding model (D-22), auth approach (D-24), streaming from first release (D-17), retrieval scope (Section 4.2: whole workspace).

**Still open:**

1. Exact Gemini generation model, its current free-tier limits, and data terms. Needed before the chat step.
2. Chunking parameters. Proposed starting point: ~500 tokens per chunk with ~75 tokens overlap, splitting on paragraph boundaries and never merging text across a PDF page break into one chunk unless a paragraph continues across it. Confirm before the processing step; tune in Phase 2.
3. Upload limits. Proposed defaults are in Section 10 (20 MB, 50 documents per user); confirm before the upload step.
4. Deployment target for the hosted demo (web, API, worker, PostgreSQL, Redis). Needed before Phase 2 step 5, but check it does not affect earlier choices.
5. Physical purge delay after soft delete (proposed: purge immediately via the cleanup job; no recycle bin).

## 13. Current project stage and next steps

**Current stage:** MVP implementation, Step 1 (scaffold + schema).

### Completed / agreed

- Product scope, MVP boundary, Phase 2 roadmap, and target/MVP data models documented.
- Design review on 17 Dec 2026: architecture diagram corrected; embedding, auth, processing, citation, and streaming decisions recorded (D-22 to D-32).

### Implementation status

| Step | Scope | Status |
|---|---|---|
| 1 | Monorepo scaffold, Docker Compose (PostgreSQL + pgvector, Redis), Prisma schema + initial migration, Express app with config validation, logging, error handling, `/health`, worker entrypoint | In progress |
| 2 | Auth: register (creates workspace), login, logout, `me`, session middleware, tests | Not started |
| 3 | Upload: storage provider, file validation, document + job creation, enqueue, list/get documents | Not started |
| 4 | Processing worker: extraction (PDF/DOCX/TXT), chunking, embeddings (Ollama), idempotent write, retries, sweeper | Not started |
| 5 | Retrieval + chat: question embedding, filtered vector search, prompt, Gemini streaming over SSE, citation validation, message persistence | Not started |
| 6 | Deletion: soft delete, job cancellation, cleanup/purge job | Not started |
| 7 | Frontend: auth pages, documents page with status, chat with citations | Not started |
| 8 | Tests, CI, README; MVP acceptance flow verified end to end | Not started |

### How another AI assistant should continue

- Start by reading this document and use the Contents section to navigate to the relevant topic.
- Treat this Markdown file as the canonical project context; do not create competing copies unless explicitly requested.
- Explain concepts and trade-offs before proposing code.
- Work incrementally; do not dump the entire application at once.
- Do not silently add features to MVP.
- Do not claim a feature is implemented merely because it appears in the target ERD.
- Keep decisions, open questions, and implementation status separate.
- When a decision changes, update this document's Decisions Log, scope tables, ERD, and next steps.
- Be candid about complexity and avoid speculative overengineering.
