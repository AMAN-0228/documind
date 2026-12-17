import { getEnv } from "./config/env.ts";
import { createApp } from "./http/app.ts";
import { createRedisRateLimiter } from "./http/middleware/rate-limit.ts";
import { createPrismaAuthRepository } from "./modules/auth/auth.repository.ts";
import { AuthService } from "./modules/auth/auth.service.ts";
import { SessionService } from "./modules/auth/session.service.ts";
import { logger } from "./lib/logger.ts";
import { createPrismaClient } from "./lib/prisma.ts";
import { createRequestRedisConnection } from "./lib/redis.ts";

const env = getEnv();
const prisma = createPrismaClient(env.DATABASE_URL);
// Request-path connection: fails fast when Redis is down. BullMQ gets its own connections (Step 3).
const redis = createRequestRedisConnection(env.REDIS_URL);

const authRepository = createPrismaAuthRepository(prisma);
const sessions = new SessionService(authRepository, { ttlDays: env.SESSION_TTL_DAYS });

const app = createApp({
  config: {
    appOrigin: env.APP_ORIGIN,
    cookies: { secure: env.NODE_ENV === "production" },
    rateLimitSecret: env.RATE_LIMIT_SECRET,
  },
  auth: {
    service: new AuthService(authRepository, sessions),
    sessions,
    rateLimiter: createRedisRateLimiter(redis),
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

async function shutdown(signal: string) {
  logger.info({ signal }, "Shutting down API");
  server.close();
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
