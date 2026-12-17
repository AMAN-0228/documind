import { createHash } from "node:crypto";
import type { Request, RequestHandler } from "express";
import type { Redis } from "ioredis";
import { AppError } from "../../lib/errors.ts";

export interface RateLimitResult {
  count: number;
  /** Seconds until the current window ends. */
  resetInSec: number;
}

/** Counts hits per key in fixed windows. */
export interface RateLimiter {
  hit(key: string, windowSec: number): Promise<RateLimitResult>;
}

/**
 * Fixed window in Redis: SET NX starts the window with its TTL, INCR counts.
 * In one MULTI so the key can never be left without an expiry.
 */
export function createRedisRateLimiter(redis: Redis): RateLimiter {
  return {
    async hit(key, windowSec) {
      const results = await redis.multi().set(key, 0, "EX", windowSec, "NX").incr(key).ttl(key).exec();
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
