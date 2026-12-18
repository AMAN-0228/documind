# Product scope (MVP)

**Read when:** deciding whether something belongs in the MVP, or checking acceptance. **Owns:** problem statement, MVP must-haves, out-of-scope list, acceptance flow.

## Problem

Information is trapped in unstructured documents. Finding passages by hand is slow, keyword search misses related wording, and a general-purpose LLM invents answers when it doesn't have the source. DocuMind answers questions from the user's own documents and shows where each answer came from.

## MVP must-haves

1. Register, log in, log out.
2. One personal workspace per user (created at registration).
3. Upload PDF, DOCX and TXT.
4. Store original files on the local filesystem (development).
5. List documents with metadata and processing status.
6. Delete a document and all its data safely.
7. Process uploads asynchronously (Redis + BullMQ).
8. Extract text, keeping page numbers where the format has them (PDF).
9. Chunk the text.
10. Embed chunks with one configured embedding model.
11. Store chunks and vectors in PostgreSQL + pgvector.
12. Semantic search over the user's documents.
13. Ask questions; get answers generated from retrieved passages (RAG), streamed.
14. Cite the source document and page (or section for DOCX/TXT).
15. Store conversations and messages; reopen them later.

## Out of MVP scope

Collections · document versioning · team workspaces and roles · hybrid search, reranking, query rewriting (these are Phase 2) · analytics and usage dashboards · multiple storage providers · multiple LLM/embedding providers with fallback · OCR for scanned documents.

See `roadmap.md` for when and how these come later.

## Language (D-41)

English is the language DocuMind is built, tested and evaluated for. Documents in other languages are accepted and processed (no language detection, no rejection: real documents mix languages), but search and answer quality for them is not tested or promised. Evaluation sets stay English.

## Acceptance flow

A user registers → uploads a supported document → sees it move QUEUED → PROCESSING → COMPLETED → opens a chat → asks a question answerable from the document → gets a streamed answer with correct citations → later reopens that conversation.

The MVP is not done until this whole path works end to end. Upload working and chat working separately is not enough.
