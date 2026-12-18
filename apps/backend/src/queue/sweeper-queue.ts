import type { Queue } from "bullmq";
import { withTimeout } from "../lib/timeout.ts";
import type { QueueJobState, SweeperQueue } from "../modules/processing/sweeper.ts";
import { createBullProcessingQueue } from "./enqueue.ts";
import type { DocumentProcessingJobData } from "./queues.ts";

/**
 * The sweeper's view of the BullMQ queue. Give the Queue a fail-fast connection
 * (createRequestRedisConnection) so a run can't hang while Redis is down.
 */
export function createBullSweeperQueue(
  queue: Queue<DocumentProcessingJobData>,
  options: { timeoutMs?: number } = {},
): SweeperQueue {
  const timeoutMs = options.timeoutMs ?? 2_000;
  const enqueuer = createBullProcessingQueue(queue, { timeoutMs });
  return {
    async getState(jobId): Promise<QueueJobState> {
      const state = await withTimeout(queue.getJobState(jobId), timeoutMs, "read job state");
      if (state === "unknown") return "missing";
      if (state === "completed" || state === "failed") return "finished";
      return "live";
    },
    async enqueue(job) {
      await enqueuer.enqueueProcessing(job);
    },
  };
}
