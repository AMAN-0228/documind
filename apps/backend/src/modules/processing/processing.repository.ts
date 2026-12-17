import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/prisma.ts";
import { toVectorLiteral } from "../embeddings/embedding-provider.ts";
import type { Chunk } from "./chunker.ts";

export interface ProcessingDocument {
  id: string;
  workspaceId: string;
  storageKey: string;
  mimeType: string;
}

export interface EmbeddedChunk extends Chunk {
  embedding: number[];
}

export interface CompletedProcessing {
  documentId: string;
  processingJobId: string;
  chunks: EmbeddedChunk[];
  embeddingModel: string;
  embeddingDimensions: number;
  pageCount: number | null;
}

/**
 * Database access for the worker. Document and job status always change in the same
 * transaction (D-26). Every write re-checks that the document isn't soft-deleted.
 */
export interface ProcessingRepository {
  /** The document, unless it is missing or soft-deleted. */
  findDocument(documentId: string): Promise<ProcessingDocument | null>;
  /**
   * Document and job → PROCESSING, job attempts + 1. False (and nothing changed) if the document
   * is gone or deleted, or the job row is missing or already finished (e.g. replaced by the sweeper).
   */
  markProcessing(documentId: string, processingJobId: string): Promise<boolean>;
  /**
   * The idempotent final write (D-28): re-check the document under a row lock, replace its chunks,
   * mark document and job COMPLETED. False, with nothing written, if the document was deleted
   * meanwhile or the job is no longer PROCESSING.
   */
  completeWithChunks(result: CompletedProcessing): Promise<boolean>;
  /** Document (unless deleted) and job → FAILED with a message shown to the user. */
  markFailed(documentId: string, processingJobId: string, message: string): Promise<void>;
}

/** Rows per INSERT statement; each row carries a 768-number vector. */
const INSERT_BATCH = 100;

export function createPrismaProcessingRepository(db: Db): ProcessingRepository {
  return {
    async findDocument(documentId) {
      return db.document.findFirst({
        where: { id: documentId, deletedAt: null },
        select: { id: true, workspaceId: true, storageKey: true, mimeType: true },
      });
    },

    async markProcessing(documentId, processingJobId) {
      return db.$transaction(async (tx) => {
        const job = await tx.processingJob.updateMany({
          where: { id: processingJobId, documentId, status: { in: ["QUEUED", "PROCESSING"] } },
          data: { status: "PROCESSING", attempts: { increment: 1 }, startedAt: new Date(), errorMessage: null },
        });
        if (job.count === 0) return false;
        const doc = await tx.document.updateMany({
          where: { id: documentId, deletedAt: null },
          data: { processingStatus: "PROCESSING", processingError: null },
        });
        if (doc.count === 0) throw new RollbackSignal();
        return true;
      }).catch((error: unknown) => {
        if (error instanceof RollbackSignal) return false;
        throw error;
      });
    },

    async completeWithChunks(result) {
      const { documentId, processingJobId } = result;
      return db
        .$transaction(
          async (tx) => {
            // Locks the document row: a soft delete (Step 6) waits for this transaction, and this
            // transaction sees a delete that committed first.
            const docs = await tx.$queryRaw<{ workspace_id: string }[]>`
              SELECT workspace_id FROM documents
              WHERE id = ${documentId}::uuid AND deleted_at IS NULL
              FOR UPDATE`;
            const workspaceId = docs[0]?.workspace_id;
            if (!workspaceId) return false;
            const jobs = await tx.$queryRaw<{ id: string }[]>`
              SELECT id FROM processing_jobs
              WHERE id = ${processingJobId}::uuid AND document_id = ${documentId}::uuid AND status = 'PROCESSING'
              FOR UPDATE`;
            if (jobs.length === 0) return false;

            await tx.$executeRaw`DELETE FROM document_chunks WHERE document_id = ${documentId}::uuid`;
            for (let i = 0; i < result.chunks.length; i += INSERT_BATCH) {
              const rows = result.chunks.slice(i, i + INSERT_BATCH).map(
                (chunk) => Prisma.sql`(
                  ${randomUUID()}::uuid, ${documentId}::uuid, ${workspaceId}::uuid, ${chunk.index}::int,
                  ${chunk.content}, ${chunk.pageStart}::int, ${chunk.pageEnd}::int, ${chunk.tokenCount}::int,
                  ${toVectorLiteral(chunk.embedding)}::vector)`,
              );
              await tx.$executeRaw`
                INSERT INTO document_chunks
                  (id, document_id, workspace_id, chunk_index, content, page_start, page_end, token_count, embedding)
                VALUES ${Prisma.join(rows)}`;
            }

            await tx.document.update({
              where: { id: documentId },
              data: {
                processingStatus: "COMPLETED",
                processingError: null,
                embeddingModel: result.embeddingModel,
                embeddingDimensions: result.embeddingDimensions,
                pageCount: result.pageCount,
              },
            });
            await tx.processingJob.update({
              where: { id: processingJobId },
              data: { status: "COMPLETED", errorMessage: null, completedAt: new Date() },
            });
            return true;
          },
          // A large document is ~1,000 rows of vectors: allow more than Prisma's 5 s default.
          { maxWait: 10_000, timeout: 120_000 },
        );
    },

    async markFailed(documentId, processingJobId, message) {
      await db.$transaction([
        db.document.updateMany({
          where: { id: documentId, deletedAt: null },
          data: { processingStatus: "FAILED", processingError: message },
        }),
        db.processingJob.updateMany({
          where: { id: processingJobId, documentId },
          data: { status: "FAILED", errorMessage: message, completedAt: new Date() },
        }),
      ]);
    },
  };
}

/** Thrown inside a transaction to roll it back without an error reaching the caller. */
class RollbackSignal extends Error {}
