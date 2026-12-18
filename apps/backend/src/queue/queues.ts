import { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { describeError } from "../lib/errors.ts";
import { logger } from "../lib/logger.ts";

export const DOCUMENT_PROCESSING_QUEUE = "document-processing";

/** Job payload. The job's BullMQ id is always the processing_jobs.id (D-27). */
export interface DocumentProcessingJobData {
  documentId: string;
  processingJobId: string;
}

export function createDocumentProcessingQueue(connection: Redis): Queue<DocumentProcessingJobData> {
  const queue = new Queue<DocumentProcessingJobData>(DOCUMENT_PROCESSING_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 24 * 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  });
  // Without a listener BullMQ prints every connection error to the console in full.
  queue.on("error", (err) => logger.warn({ err: describeError(err) }, "Processing queue error"));
  return queue;
}
