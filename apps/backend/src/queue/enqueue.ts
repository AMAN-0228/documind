import type { Queue } from "bullmq";
import { withTimeout } from "../lib/timeout.ts";
import type { DocumentProcessingJobData } from "./queues.ts";

export const PROCESS_DOCUMENT_JOB = "process-document";

/** Puts a document on the processing queue. Narrow so the API can be tested with a fake. */
export interface ProcessingQueue {
  /** Returns the queue's job id, which is always `processingJobId` (D-27). */
  enqueueProcessing(job: DocumentProcessingJobData): Promise<string>;
  /**
   * Takes a job off the queue if it hasn't started. "kept" if it is running (locked by a worker)
   * or already gone: a running job re-checks the deletion itself (D-28).
   */
  removeProcessing(processingJobId: string): Promise<"removed" | "kept">;
}

/**
 * BullMQ-backed queue. The job id is the processing_jobs.id, so enqueueing the same job twice
 * (e.g. the sweeper retrying after a lost response) is a no-op rather than a duplicate.
 *
 * Give the Queue a connection from createRequestRedisConnection: with BullMQ's worker settings
 * (no retry limit, offline queue) `add` waits forever while Redis is down. The timeout is a second guard.
 */
export function createBullProcessingQueue(
  queue: Queue<DocumentProcessingJobData>,
  options: { timeoutMs?: number } = {},
): ProcessingQueue {
  const timeoutMs = options.timeoutMs ?? 2_000;
  return {
    async enqueueProcessing(data) {
      const job = await withTimeout(
        queue.add(PROCESS_DOCUMENT_JOB, data, { jobId: data.processingJobId }),
        timeoutMs,
        "enqueue processing job",
      );
      return job.id ?? data.processingJobId;
    },
    async removeProcessing(processingJobId) {
      // Resolves 0 (rather than throwing) when the job doesn't exist or a worker holds its lock.
      const removed = await withTimeout(queue.remove(processingJobId), timeoutMs, "remove processing job");
      return removed === 1 ? "removed" : "kept";
    },
  };
}
