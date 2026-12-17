import { Redis } from "ioredis";
import { logger } from "./logger.ts";

/**
 * BullMQ requires `maxRetriesPerRequest: null` on connections used by workers.
 * Each Queue/Worker should get its own connection.
 */
export function createRedisConnection(redisUrl: string): Redis {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  // Without a listener ioredis prints "Unhandled error event" on every reconnect attempt.
  connection.on("error", (err) => logger.warn({ err: err.message }, "Redis connection error"));
  return connection;
}
