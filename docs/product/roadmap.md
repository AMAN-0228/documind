# Roadmap (post-MVP)

**Read when:** working on anything after MVP acceptance, or designing MVP code that a later feature will change. **Owns:** Phase 2 plan and later-feature behavior.

## Phase 2 (in this order; D-23)

Each step is measured against the previous one with the same evaluation set. The results table goes in the README; it is the project's main interview story.

1. **Evaluation harness.** 40–50 questions over 4–5 public PDFs, each marked with the expected document and page, plus ~10 unanswerable questions. Metrics: Recall@5, MRR, answer correctness (LLM judge + manual spot check), citation accuracy, refusal rate on unanswerable questions. Store runs (a new `eval_runs` table or JSON files; decide then).
2. **Hybrid search.** Postgres full-text (`tsvector` column + GIN index on chunks) + vector search, merged with Reciprocal Rank Fusion. Re-evaluate.
3. **Reranking.** Rerank merged candidates (rerank API or LLM). Re-evaluate.
4. **Query rewriting** for follow-up questions, only if the evaluation shows follow-ups are weak.
5. **Hosted demo:** preloaded public documents, per-user quotas, R2 storage, Gemini embeddings in the demo database (D-22). Verify Gemini data terms before accepting public uploads.

## Later features (after Phase 2)

| Feature | Behavior (decided) | Schema change | Flow changes |
|---|---|---|---|
| Collections | Optional folder per document. Moving a document only changes `collection_id`; no re-processing (D-14). Deleting a collection sets documents' `collection_id` to null (D-20). | `collections` table; nullable `documents.collection_id` | Listing/filtering, collection CRUD, optional retrieval filter |
| Versioning | A document is the stable identity; each upload/replacement is an immutable version with its own file, status and chunks. Search uses the active version (D-13). Restoring an old version creates a new version from it; history is never rewound (D-12). | `document_versions`; `documents.active_version_id`; chunks and jobs move to `document_version_id` | Upload/replace, processing, retries, search, citations, deletion, history UI |
| Team workspaces | Workspaces with members and roles | `workspace_members` | Authorization, invites, workspace switcher |
| Usage analytics | Record provider/model/tokens per call | `ai_usage_records` | Instrument model calls; reports |

The target schema and the versioning migration steps are in `architecture/target-data-model.md`. Don't build abstractions in MVP code just to avoid these future changes; they will need real migrations.
