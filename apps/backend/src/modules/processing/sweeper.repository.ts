import type { Db } from "../../lib/prisma.ts";
import { lockLiveDocument } from "./processing.repository.ts";

export interface SweepCandidate {
  processingJobId: string;
  documentId: string;
  status: "QUEUED" | "PROCESSING";
  createdAt: Date;
}

/** Position after the last candidate of the previous page (keyset pagination). */
export interface SweepCursor {
  createdAt: Date;
  processingJobId: string;
}

export type ReplaceResult = { replacedBy: string } | "exhausted" | "skipped";

export interface SweeperRepository {
  /**
   * Jobs QUEUED since before `queuedBefore`, or PROCESSING since before `processingBefore`, of
   * non-deleted documents, oldest first, starting after `after`.
   */
  findCandidates(input: {
    queuedBefore: Date;
    processingBefore: Date;
    limit: number;
    after?: SweepCursor;
  }): Promise<SweepCandidate[]>;
  /**
   * Fails the job (if it still has `expected` status) and starts a new job row for the document,
   * or marks the document FAILED once it has `maxJobs` job rows. "skipped" if the job changed meanwhile.
   */
  replaceJob(candidate: SweepCandidate, options: { maxJobs: number; failureMessage: string }): Promise<ReplaceResult>;
  setQueueJobId(processingJobId: string): Promise<void>;
  /** Removes expired sessions; returns how many. */
  deleteExpiredSessions(now: Date): Promise<number>;
  /** Soft-deleted documents still to purge, longest-deleted first, starting after `after`. */
  findDeletedDocuments(input: { limit: number; after?: DeletedCursor }): Promise<DeletedDocument[]>;
  /**
   * Deletes the row of a soft-deleted document; its chunks and processing jobs cascade. Never
   * touches a document that isn't marked deleted. False if it was already gone.
   */
  purgeDocument(documentId: string): Promise<boolean>;
}

export interface DeletedDocument {
  documentId: string;
  storageKey: string;
  deletedAt: Date;
}

/** Position in the (deleted_at, id) order, so a run can page past documents that fail to purge. */
export interface DeletedCursor {
  deletedAt: Date;
  documentId: string;
}

export function createPrismaSweeperRepository(db: Db): SweeperRepository {
  return {
    async findCandidates({ queuedBefore, processingBefore, limit, after }) {
      const rows = await db.processingJob.findMany({
        where: {
          document: { deletedAt: null },
          OR: [
            { status: "QUEUED", createdAt: { lt: queuedBefore } },
            { status: "PROCESSING", startedAt: { lt: processingBefore } },
          ],
          ...(after
            ? {
                AND: [
                  {
                    OR: [
                      { createdAt: { gt: after.createdAt } },
                      { createdAt: after.createdAt, id: { gt: after.processingJobId } },
                    ],
                  },
                ],
              }
            : {}),
        },
        select: { id: true, documentId: true, status: true, createdAt: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: limit,
      });
      return rows.map((row) => ({
        processingJobId: row.id,
        documentId: row.documentId,
        status: row.status as "QUEUED" | "PROCESSING",
        createdAt: row.createdAt,
      }));
    },

    async replaceJob(candidate, { maxJobs, failureMessage }) {
      return db.$transaction(async (tx) => {
        // Lock order: document first, then the job (see processing.repository.ts).
        if (!(await lockLiveDocument(tx, candidate.documentId))) return "skipped" as const;
        const stale = await tx.processingJob.updateMany({
          where: { id: candidate.processingJobId, documentId: candidate.documentId, status: candidate.status },
          data: { status: "FAILED", errorMessage: "Stuck job replaced by the sweeper", completedAt: new Date() },
        });
        if (stale.count === 0) return "skipped" as const;

        const jobs = await tx.processingJob.count({ where: { documentId: candidate.documentId } });
        if (jobs >= maxJobs) {
          await tx.document.update({
            where: { id: candidate.documentId },
            data: { processingStatus: "FAILED", processingError: failureMessage },
          });
          return "exhausted" as const;
        }
        const next = await tx.processingJob.create({
          data: { documentId: candidate.documentId, status: "QUEUED" },
          select: { id: true },
        });
        await tx.document.update({
          where: { id: candidate.documentId },
          data: { processingStatus: "QUEUED", processingError: null },
        });
        return { replacedBy: next.id };
      });
    },

    async setQueueJobId(processingJobId) {
      await db.processingJob.update({ where: { id: processingJobId }, data: { queueJobId: processingJobId } });
    },

    async deleteExpiredSessions(now) {
      const result = await db.session.deleteMany({ where: { expiresAt: { lte: now } } });
      return result.count;
    },

    async findDeletedDocuments({ limit, after }) {
      const rows = await db.document.findMany({
        where: after
          ? {
              OR: [
                { deletedAt: { gt: after.deletedAt } },
                { deletedAt: after.deletedAt, id: { gt: after.documentId } },
              ],
            }
          : { deletedAt: { not: null } },
        orderBy: [{ deletedAt: "asc" }, { id: "asc" }],
        take: limit,
        select: { id: true, storageKey: true, deletedAt: true },
      });
      return rows.map((row) => ({ documentId: row.id, storageKey: row.storageKey, deletedAt: row.deletedAt! }));
    },

    async purgeDocument(documentId) {
      // A worker still finishing this document holds its row lock (completeWithChunks, markFailed);
      // the delete waits for it, and the worker has already seen deleted_at and written nothing.
      const result = await db.document.deleteMany({ where: { id: documentId, deletedAt: { not: null } } });
      return result.count > 0;
    },
  };
}
