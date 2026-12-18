import { getEnv } from "./config/env.ts";
import { createApp } from "./http/app.ts";
import { createRedisRateLimiter } from "./http/middleware/rate-limit.ts";
import { createPrismaAuthRepository } from "./modules/auth/auth.repository.ts";
import { AuthService } from "./modules/auth/auth.service.ts";
import { SessionService } from "./modules/auth/session.service.ts";
import { createPrismaConversationsRepository } from "./modules/chat/conversations.repository.ts";
import { ConversationsService } from "./modules/chat/conversations.service.ts";
import { createGeminiLlmProvider } from "./modules/chat/gemini.ts";
import { createPrismaDocumentsRepository } from "./modules/documents/documents.repository.ts";
import { createEmbeddingProvider } from "./modules/embeddings/index.ts";
import { createPrismaRetrievalRepository } from "./modules/retrieval/retrieval.repository.ts";
import { RetrievalService } from "./modules/retrieval/retrieval.service.ts";
import { DocumentsService } from "./modules/documents/documents.service.ts";
import { LocalStorage } from "./modules/storage/local-storage.ts";
import { createBullProcessingQueue } from "./queue/enqueue.ts";
import { createDocumentProcessingQueue } from "./queue/queues.ts";
import { logger } from "./lib/logger.ts";
import { createPrismaClient } from "./lib/prisma.ts";
import { createRequestRedisConnection } from "./lib/redis.ts";

const env = getEnv();
// Chat answers come from Gemini (D-09, D-42); without a key the API would only fail at the first question.
if (!env.GEMINI_API_KEY) {
  throw new Error("Invalid environment configuration:\n  - GEMINI_API_KEY is required to run the API (chat uses Gemini)");
}
const prisma = createPrismaClient(env.DATABASE_URL);
// Request-path connection: fails fast when Redis is down. BullMQ gets its own connections (Step 3).
const redis = createRequestRedisConnection(env.REDIS_URL);

// The producer queue gets its own fail-fast connection, so an upload never waits on a down Redis.
const processingQueue = createDocumentProcessingQueue(createRequestRedisConnection(env.REDIS_URL));

const authRepository = createPrismaAuthRepository(prisma);
const sessions = new SessionService(authRepository, { ttlDays: env.SESSION_TTL_DAYS });
const rateLimiter = createRedisRateLimiter(redis);

const app = createApp({
  config: {
    appOrigin: env.APP_ORIGIN,
    cookies: { secure: env.NODE_ENV === "production" },
    rateLimitSecret: env.RATE_LIMIT_SECRET,
    trustProxy: env.TRUST_PROXY,
  },
  auth: {
    service: new AuthService(authRepository, sessions),
    sessions,
    rateLimiter,
  },
  documents: {
    service: new DocumentsService({
      repo: createPrismaDocumentsRepository(prisma),
      storage: new LocalStorage(env.STORAGE_DIR),
      queue: createBullProcessingQueue(processingQueue),
      maxDocuments: env.MAX_DOCUMENTS_PER_USER,
    }),
    maxUploadBytes: Math.floor(env.MAX_UPLOAD_MB * 1024 * 1024),
  },
  conversations: {
    service: new ConversationsService({
      repo: createPrismaConversationsRepository(prisma),
      // Questions are embedded with the same provider and model as the chunks (D-22).
      retrieval: new RetrievalService({
        repo: createPrismaRetrievalRepository(prisma),
        embeddings: createEmbeddingProvider(env),
      }),
      llm: createGeminiLlmProvider({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL }),
    }),
    rateLimiter,
  },
  health: {
    database: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
    redis: async () => {
      await redis.ping();
    },
  },
});

const server = app.listen(env.API_PORT, () => {
  logger.info({ port: env.API_PORT }, "DocuMind API listening");
});

let shuttingDown = false;
async function shutdown(signal: string) {
  // Ctrl-C under `tsx watch` delivers SIGINT twice (to the watcher's group and relayed by it).
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Shutting down API");
  // Stop accepting connections and let requests in progress finish (at most 10 s).
  await Promise.race([
    new Promise<void>((resolve) => server.close(() => resolve())),
    new Promise<void>((resolve) => setTimeout(resolve, 10_000).unref()),
  ]);
  await Promise.allSettled([prisma.$disconnect(), redis.quit(), processingQueue.close()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
