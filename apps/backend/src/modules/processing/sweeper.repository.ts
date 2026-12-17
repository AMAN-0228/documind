import type { Db } from "../../lib/prisma.ts";

export interface SweepCandidate {
  processingJobId: string;
  documentId: string;
  status: "QUEUED" | "PROCESSING";
}

export type ReplaceResult = { replacedBy: string } | "exhausted" | "skipped";

export interface SweeperRepository {
  /** Jobs QUEUED since before `queuedBefore`, or PROCESSING since before `processingBefore`, of non-deleted documents. */
  findCandidates(input: { queuedBefore: Date; processingBefore: Date; limit: number }): Promise<SweepCandidate[]>;
  /**
   * Fails the job (if it still has `expected` status) and starts a new job row for the document,
   * or marks the document FAILED once it has `maxJobs` job rows. "skipped" if the job changed meanwhile.
   */
  replaceJob(candidate: SweepCandidate, options: { maxJobs: number; failureMessage: string }): Promise<ReplaceResult>;
  setQueueJobId(processingJobId: string): Promise<void>;
  /** Removes expired sessions; returns how many. */
  deleteExpiredSessions(now: Date): Promise<number>;
}

export function createPrismaSweeperRepository(db: Db): SweeperRepository {
  return {
    async findCandidates({ queuedBefore, processingBefore, limit }) {
      const rows = await db.processingJob.findMany({
        where: {
          document: { deletedAt: null },
          OR: [
            { status: "QUEUED", createdAt: { lt: queuedBefore } },
            { status: "PROCESSING", startedAt: { lt: processingBefore } },
          ],
        },
        select: { id: true, documentId: true, status: true },
        orderBy: { createdAt: "asc" },
        take: limit,
      });
      return rows.map((row) => ({
        processingJobId: row.id,
        documentId: row.documentId,
        status: row.status as "QUEUED" | "PROCESSING",
      }));
    },

    async replaceJob(candidate, { maxJobs, failureMessage }) {
      return db.$transaction(async (tx) => {
        const stale = await tx.processingJob.updateMany({
          where: { id: candidate.processingJobId, documentId: candidate.documentId, status: candidate.status },
          data: { status: "FAILED", errorMessage: "Stuck job replaced by the sweeper", completedAt: new Date() },
        });
        if (stale.count === 0) return "skipped" as const;

        const jobs = await tx.processingJob.count({ where: { documentId: candidate.documentId } });
        if (jobs >= maxJobs) {
          await tx.document.updateMany({
            where: { id: candidate.documentId, deletedAt: null },
            data: { processingStatus: "FAILED", processingError: failureMessage },
          });
          return "exhausted" as const;
        }
        const next = await tx.processingJob.create({
          data: { documentId: candidate.documentId, status: "QUEUED" },
          select: { id: true },
        });
        await tx.document.updateMany({
          where: { id: candidate.documentId, deletedAt: null },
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
  };
}
