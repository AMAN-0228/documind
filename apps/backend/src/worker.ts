import { Worker } from "bullmq";
import { getEnv } from "./config/env.ts";
import { describeError } from "./lib/errors.ts";
import { logger } from "./lib/logger.ts";
import { createPrismaClient } from "./lib/prisma.ts";
import { createRedisConnection, createRequestRedisConnection } from "./lib/redis.ts";
import { createEmbeddingProvider } from "./modules/embeddings/index.ts";
import { extractText } from "./modules/processing/extract/index.ts";
import { createProcessDocumentHandler } from "./modules/processing/pipeline.ts";
import { createPrismaProcessingRepository } from "./modules/processing/processing.repository.ts";
import { createPrismaSweeperRepository } from "./modules/processing/sweeper.repository.ts";
import { createSweeper } from "./modules/processing/sweeper.ts";
import { LocalStorage } from "./modules/storage/local-storage.ts";
import { createDocumentProcessingQueue, DOCUMENT_PROCESSING_QUEUE, type DocumentProcessingJobData } from "./queue/queues.ts";
import { createBullSweeperQueue } from "./queue/sweeper-queue.ts";

const env = getEnv();
const prisma = createPrismaClient(env.DATABASE_URL);
// BullMQ's worker connection must wait out Redis outages (no retry limit).
const connection = createRedisConnection(env.REDIS_URL);
// The sweeper's queue connection fails fast instead, so one run can't hang.
const sweeperConnection = createRequestRedisConnection(env.REDIS_URL);
const sweeperQueue = createDocumentProcessingQueue(sweeperConnection);

const storage = new LocalStorage(env.STORAGE_DIR);

const processDocument = createProcessDocumentHandler({
  repo: createPrismaProcessingRepository(prisma),
  storage,
  extract: extractText,
  embeddings: createEmbeddingProvider(env),
  log: logger,
});

const worker = new Worker<DocumentProcessingJobData>(DOCUMENT_PROCESSING_QUEUE, (job) => processDocument(job), {
  connection,
  concurrency: 2,
});

const sweeper = createSweeper({
  repo: createPrismaSweeperRepository(prisma),
  queue: createBullSweeperQueue(sweeperQueue),
  // Purges the files of deleted documents (D-43).
  storage,
  log: logger,
});
sweeper.start();

worker.on("ready", () => logger.info({ queue: DOCUMENT_PROCESSING_QUEUE }, "DocuMind worker ready"));
// The handler logs the reason; this only records the final state BullMQ reached.
worker.on("failed", (job, err) =>
  logger.warn({ jobId: job?.id, attemptsMade: job?.attemptsMade, err: describeError(err) }, "Job failed"),
);
worker.on("error", (err) => logger.error({ err: describeError(err) }, "Worker error"));

let shuttingDown = false;
async function shutdown(signal: string) {
  // Ctrl-C under `tsx watch` delivers SIGINT twice (to the watcher's group and relayed by it).
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Shutting down worker");
  await sweeper.stop();
  await worker.close(); // waits for in-flight jobs to finish
  await Promise.allSettled([sweeperQueue.close(), prisma.$disconnect(), connection.quit(), sweeperConnection.quit()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
