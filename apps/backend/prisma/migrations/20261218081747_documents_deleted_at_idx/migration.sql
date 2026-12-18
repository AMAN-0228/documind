-- The sweeper's purge reads deleted documents across all workspaces in deleted_at order (Step 6).
-- (Prisma generated DROP INDEX "document_chunks_embedding_hnsw_idx" here; removed, see conventions/backend.md.)

-- CreateIndex
CREATE INDEX "documents_deleted_at_idx" ON "documents"("deleted_at");
