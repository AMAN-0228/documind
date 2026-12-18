import type { Logger } from "pino";
import { describeError } from "../../lib/errors.ts";
import type { DocumentProcessingJobData } from "../../queue/queues.ts";
import type { StorageProvider } from "../storage/storage.ts";
import { PROCESSING_MESSAGES } from "./errors.ts";
import type { DeletedCursor, SweepCandidate, SweepCursor, SweeperRepository } from "./sweeper.repository.ts";

/** What BullMQ knows about a job id: still to run or running, done (completed/failed), or nothing. */
export type QueueJobState = "live" | "finished" | "missing";

export interface SweeperQueue {
  getState(jobId: string): Promise<QueueJobState>;
  enqueue(job: DocumentProcessingJobData): Promise<void>;
}

export interface SweeperOptions {
  intervalMs?: number;
  /** A QUEUED job older than this is checked against the queue. */
  queuedAfterMs?: number;
  /** A PROCESSING job started longer ago than this is checked against the queue. */
  processingAfterMs?: number;
  /** Job rows per document before the sweeper gives up and marks it FAILED. */
  maxJobsPerDocument?: number;
  /** Candidates read per query. */
  batchSize?: number;
  /** Candidates checked per run; the rest wait for the next run. */
  maxPerRun?: number;
  /** Soft-deleted documents purged per run; the rest wait for the next run. */
  purgePerRun?: number;
  /**
   * Deleted documents looked at per run, purged or not. Documents that keep failing (e.g. a file
   * that can't be removed) are paged past, so they never hold up the rest beyond this many.
   */
  purgeScanPerRun?: number;
  now?: () => Date;
}

export interface SweepReport {
  checked: number;
  requeued: number;
  replaced: number;
  exhausted: number;
  expiredSessions: number;
  purged: number;
  errors: number;
}

export interface Sweeper {
  runOnce(): Promise<SweepReport>;
  start(): void;
  /** Stops the timer and waits for a run in progress. */
  stop(): Promise<void>;
}

/**
 * Periodic repair inside the worker process (flows/upload-processing.md, "Sweeper"):
 * - a job still QUEUED after 2 minutes that BullMQ doesn't have (enqueue failed at upload) is
 *   enqueued again under the same id (D-27);
 * - a QUEUED or PROCESSING job that BullMQ has finished or lost (e.g. the worker died and its final
 *   status write failed) is replaced by a new job row with a new id, because re-adding the old id
 *   would be ignored. After `maxJobsPerDocument` rows the document is marked FAILED instead;
 * - a job BullMQ still has (waiting, delayed or active) is left alone: BullMQ restarts jobs whose
 *   worker died on its own;
 * - expired sessions are deleted;
 * - soft-deleted documents are purged on the next run (D-19, D-43): file first, then the row
 *   (chunks and jobs cascade). A file that can't be deleted keeps the row, so the next run tries again; every step
 *   tolerates its work being done already, so purging is safe to repeat.
 */
export function createSweeper(
  deps: { repo: SweeperRepository; queue: SweeperQueue; storage: Pick<StorageProvider, "delete">; log: Logger },
  options: SweeperOptions = {},
): Sweeper {
  const intervalMs = options.intervalMs ?? 60_000;
  const queuedAfterMs = options.queuedAfterMs ?? 2 * 60_000;
  const processingAfterMs = options.processingAfterMs ?? 15 * 60_000;
  const maxJobs = options.maxJobsPerDocument ?? 3;
  const batchSize = options.batchSize ?? 100;
  const maxPerRun = options.maxPerRun ?? 1_000;
  const purgePerRun = options.purgePerRun ?? 50;
  const purgeScanPerRun = Math.max(options.purgeScanPerRun ?? 500, purgePerRun);
  const now = options.now ?? (() => new Date());
  const log = deps.log.child({ component: "sweeper" });

  let timer: NodeJS.Timeout | undefined;
  let running: Promise<SweepReport> | undefined;

  async function sweepJob(candidate: SweepCandidate, report: SweepReport) {
    const state = await deps.queue.getState(candidate.processingJobId);
    if (state === "live") return;

    if (state === "missing" && candidate.status === "QUEUED") {
      await deps.queue.enqueue({ documentId: candidate.documentId, processingJobId: candidate.processingJobId });
      await deps.repo.setQueueJobId(candidate.processingJobId);
      report.requeued++;
      log.info(logFields(candidate), "Re-enqueued a job the queue didn't have");
      return;
    }

    const result = await deps.repo.replaceJob(candidate, {
      maxJobs,
      failureMessage: PROCESSING_MESSAGES.failedAfterRetries,
    });
    if (result === "skipped") return;
    if (result === "exhausted") {
      report.exhausted++;
      log.warn({ ...logFields(candidate), queueState: state }, "Stuck job and no attempts left; document marked FAILED");
      return;
    }
    // If this enqueue fails, the new row is QUEUED and the next run enqueues it.
    await deps.queue.enqueue({ documentId: candidate.documentId, processingJobId: result.replacedBy });
    await deps.repo.setQueueJobId(result.replacedBy);
    report.replaced++;
    log.warn({ ...logFields(candidate), queueState: state, replacedBy: result.replacedBy }, "Replaced a stuck job");
  }

  async function run(): Promise<SweepReport> {
    const report: SweepReport = { checked: 0, requeued: 0, replaced: 0, exhausted: 0, expiredSessions: 0, purged: 0, errors: 0 };
    const at = now();
    try {
      // Page through every candidate (keyset pagination), not just the oldest page: during a
      // backlog the oldest jobs are all still live in BullMQ, and newer stuck ones must be reached.
      let after: SweepCursor | undefined;
      let checked = 0;
      while (checked < maxPerRun) {
        const page = await deps.repo.findCandidates({
          queuedBefore: new Date(at.getTime() - queuedAfterMs),
          processingBefore: new Date(at.getTime() - processingAfterMs),
          limit: Math.min(batchSize, maxPerRun - checked),
          after,
        });
        for (const candidate of page) {
          try {
            await sweepJob(candidate, report);
          } catch (error) {
            report.errors++;
            log.error({ ...logFields(candidate), err: describeError(error) }, "Sweeping a job failed");
          }
        }
        checked += page.length;
        const last = page.at(-1);
        if (!last || page.length < batchSize) break;
        after = { createdAt: last.createdAt, processingJobId: last.processingJobId };
      }
      report.checked = checked;
    } catch (error) {
      report.errors++;
      log.error({ err: describeError(error) }, "Finding stuck jobs failed");
    }

    try {
      report.expiredSessions = await deps.repo.deleteExpiredSessions(at);
    } catch (error) {
      report.errors++;
      log.error({ err: describeError(error) }, "Deleting expired sessions failed");
    }

    try {
      let after: DeletedCursor | undefined;
      let scanned = 0;
      while (report.purged < purgePerRun && scanned < purgeScanPerRun) {
        const page = await deps.repo.findDeletedDocuments({ limit: purgePerRun, after });
        for (const document of page) {
          if (report.purged >= purgePerRun || scanned >= purgeScanPerRun) break;
          scanned++;
          try {
            // File first: if the row went first and the file delete then failed, nothing would
            // point at the file any more and it would never be cleaned up.
            await deps.storage.delete(document.storageKey);
            if (await deps.repo.purgeDocument(document.documentId)) report.purged++;
          } catch (error) {
            report.errors++;
            log.error({ documentId: document.documentId, err: describeError(error) }, "Purging a deleted document failed");
          }
        }
        const last = page.at(-1);
        if (!last || page.length < purgePerRun) break;
        after = { deletedAt: last.deletedAt, documentId: last.documentId };
      }
    } catch (error) {
      report.errors++;
      log.error({ err: describeError(error) }, "Finding deleted documents failed");
    }
    return report;
  }

  return {
    runOnce() {
      // Never two runs at once: a slow run (Redis or the DB timing out) would otherwise pile up.
      running ??= run().finally(() => {
        running = undefined;
      });
      return running;
    },
    start() {
      if (timer) return;
      timer = setInterval(() => void this.runOnce(), intervalMs);
      timer.unref();
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      await running;
    },
  };
}

function logFields(candidate: SweepCandidate) {
  return { processingJobId: candidate.processingJobId, documentId: candidate.documentId, status: candidate.status };
}
