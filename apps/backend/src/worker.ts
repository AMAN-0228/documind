import { Worker } from "bullmq";
import { getEnv } from "./config/env.ts";
import { logger } from "./lib/logger.ts";
import { createPrismaClient } from "./lib/prisma.ts";
import { createRedisConnection } from "./lib/redis.ts";
import { DOCUMENT_PROCESSING_QUEUE, type DocumentProcessingJobData } from "./queue/queues.ts";

const env = getEnv();
const prisma = createPrismaClient(env.DATABASE_URL);
const connection = createRedisConnection(env.REDIS_URL);

/**
 * Worker entrypoint. The processing pipeline (extract → chunk → embed → idempotent write)
 * and the sweeper are implemented in Step 4; until then jobs fail with a clear message.
 */
const worker = new Worker<DocumentProcessingJobData>(
  DOCUMENT_PROCESSING_QUEUE,
  async (job) => {
    logger.warn({ jobId: job.id, documentId: job.data.documentId }, "Processing pipeline not implemented yet (Step 4)");
    throw new Error("Document processing is not implemented yet");
  },
  { connection, concurrency: 2 },
);

worker.on("ready", () => logger.info({ queue: DOCUMENT_PROCESSING_QUEUE }, "DocuMind worker ready"));
worker.on("failed", (job, err) => logger.error({ jobId: job?.id, err: err.message }, "Job failed"));

async function shutdown(signal: string) {
  logger.info({ signal }, "Shutting down worker");
  await worker.close(); // waits for in-flight jobs to finish
  await Promise.allSettled([prisma.$disconnect(), connection.quit()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
