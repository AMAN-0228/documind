import { Redis } from "ioredis";
import { describeError } from "./errors.ts";
import { logger } from "./logger.ts";

/**
 * For BullMQ queues and workers only.
 * BullMQ requires `maxRetriesPerRequest: null` on connections used by workers.
 * Each Queue/Worker should get its own connection.
 */
export function createRedisConnection(redisUrl: string): Redis {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  // Without a listener ioredis prints "Unhandled error event" on every reconnect attempt.
  connection.on("error", (err) => logger.warn({ err: describeError(err) }, "Redis connection error"));
  return connection;
}

/**
 * For Redis calls made while handling an HTTP request (rate limiting, health).
 * Unlike the BullMQ connection, commands fail fast while Redis is unreachable instead of
 * queueing until it comes back, so a request gets an error rather than hanging.
 */
export function createRequestRedisConnection(redisUrl: string): Redis {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 2_000 });
  connection.on("error", (err) => logger.warn({ err: describeError(err) }, "Redis connection error"));
  return connection;
}
