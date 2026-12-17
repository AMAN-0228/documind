import { createHash } from "node:crypto";
import type { Request, RequestHandler } from "express";
import type { Redis } from "ioredis";
import { AppError } from "../../lib/errors.ts";
import { withTimeout } from "../../lib/timeout.ts";

export interface RateLimitResult {
  count: number;
  /** Seconds until the current window ends. */
  resetInSec: number;
}

/** Counts hits per key in fixed windows. */
export interface RateLimiter {
  hit(key: string, windowSec: number): Promise<RateLimitResult>;
}

/** The part of an ioredis client the rate limiter uses; narrow so tests can fake it. */
export type RateLimitRedis = Pick<Redis, "multi">;

/**
 * Fixed window in Redis: SET NX starts the window with its TTL, INCR counts.
 * In one MULTI so the key can never be left without an expiry.
 *
 * Use a connection from createRequestRedisConnection (fails fast when Redis is down); the timeout
 * is a second guard so a request can never wait on Redis indefinitely.
 */
export function createRedisRateLimiter(redis: RateLimitRedis, options: { timeoutMs?: number } = {}): RateLimiter {
  const timeoutMs = options.timeoutMs ?? 1_000;
  return {
    async hit(key, windowSec) {
      const exec = redis.multi().set(key, 0, "EX", windowSec, "NX").incr(key).ttl(key).exec();
      const results = await withTimeout(exec, timeoutMs, "rate limit");
      if (!results) throw new Error("Rate limit transaction was aborted");
      for (const [err] of results) if (err) throw err;
      const count = Number(results[1]?.[1]);
      const ttl = Number(results[2]?.[1]);
      return { count, resetInSec: ttl > 0 ? ttl : windowSec };
    },
  };
}

export interface RateLimitRule {
  name: string;
  limit: number;
  windowSec: number;
  /** Returns the identity to count against, or null to skip this rule for the request. */
  key: (req: Request) => string | null;
}

/**
 * Counts the request against every rule and rejects with 429 if any rule is over its limit.
 * A Redis failure propagates as a 500: auth endpoints fail closed rather than going unlimited.
 */
export function rateLimit(limiter: RateLimiter, rules: RateLimitRule[]): RequestHandler {
  return async (req, res, next) => {
    let retryAfter = 0;
    for (const rule of rules) {
      const id = rule.key(req);
      if (id === null) continue;
      const { count, resetInSec } = await limiter.hit(`rl:${rule.name}:${id}`, rule.windowSec);
      if (count > rule.limit) retryAfter = Math.max(retryAfter, resetInSec);
    }
    if (retryAfter > 0) {
      res.setHeader("Retry-After", String(retryAfter));
      throw new AppError(429, "RATE_LIMITED", "Too many attempts. Try again later.");
    }
    next();
  };
}

/** Hashed so Redis keys don't hold raw email addresses. */
export function hashKeyPart(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}
