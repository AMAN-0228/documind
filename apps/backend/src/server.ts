import { getEnv } from "./config/env.ts";
import { createApp } from "./http/app.ts";
import { logger } from "./lib/logger.ts";
import { createPrismaClient } from "./lib/prisma.ts";
import { createRedisConnection } from "./lib/redis.ts";

const env = getEnv();
const prisma = createPrismaClient(env.DATABASE_URL);
const redis = createRedisConnection(env.REDIS_URL);

const app = createApp({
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

async function shutdown(signal: string) {
  logger.info({ signal }, "Shutting down API");
  server.close();
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
