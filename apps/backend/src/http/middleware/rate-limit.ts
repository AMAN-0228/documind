import { createHmac } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import type { Redis } from "ioredis";
import { AppError, describeError } from "../../lib/errors.ts";
import { withTimeout } from "../../lib/timeout.ts";

export interface RateLimitResult {
  count: number;
  /** Seconds until the current window ends. */
  resetInSec: number;
}

/** Counts hits per key in fixed windows. */
export interface RateLimiter {
  hit(key: string, windowSec: number): Promise<RateLimitResult>;
  /** Takes back one hit, if the window still exists. Never creates a key. */
  refund(key: string): Promise<void>;
}

/** The part of an ioredis client the rate limiter uses; narrow so tests can fake it. */
export type RateLimitRedis = Pick<Redis, "multi" | "eval">;

// A plain DECR on an expired key would create it at -1 with no TTL: a permanent extra attempt.
const REFUND_SCRIPT = `if redis.call("EXISTS", KEYS[1]) == 1 then return redis.call("DECR", KEYS[1]) end return 0`;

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
    async refund(key) {
      await withTimeout(redis.eval(REFUND_SCRIPT, 1, key), timeoutMs, "rate limit refund");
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

const REFUND = "rateLimitRefund";

export interface RateLimitOptions {
  /**
   * What a limiter (Redis) failure does. "closed" (default): the request fails with a 500, so auth
   * endpoints never go unlimited. "open": the request goes through unlimited and a warning is
   * logged, for endpoints where availability matters more than the limit (chat, D-42).
   */
  onLimiterError?: "closed" | "open";
}

/**
 * Counts the request against every rule and rejects with 429 if any rule is over its limit.
 * Counting happens up front, so parallel requests can't slip past the limit; a handler whose
 * attempt shouldn't count (a successful login) calls refundRateLimit to take it back.
 */
export function rateLimit(limiter: RateLimiter, rules: RateLimitRule[], options: RateLimitOptions = {}): RequestHandler {
  return async (req, res, next) => {
    let retryAfter = 0;
    const counted: string[] = [];
    for (const rule of rules) {
      const id = rule.key(req);
      if (id === null) continue;
      const key = `rl:${rule.name}:${id}`;
      let result: RateLimitResult;
      try {
        result = await limiter.hit(key, rule.windowSec);
      } catch (err) {
        if (options.onLimiterError !== "open") throw err;
        req.log?.warn({ err: describeError(err), rule: rule.name }, "Rate limiter unavailable; request allowed without a limit");
        next();
        return;
      }
      const { count, resetInSec } = result;
      counted.push(key);
      if (count > rule.limit) retryAfter = Math.max(retryAfter, resetInSec);
    }
    if (retryAfter > 0) {
      res.setHeader("Retry-After", String(retryAfter));
      throw new AppError(429, "RATE_LIMITED", "Too many attempts. Try again later.");
    }
    res.locals[REFUND] = async () => {
      await Promise.all(counted.map((key) => limiter.refund(key)));
    };
    next();
  };
}

/**
 * Takes back this request's hits. Best effort: a failed refund only costs the user one attempt,
 * so it is logged rather than failing a request that already succeeded.
 */
export async function refundRateLimit(req: Request, res: Response): Promise<void> {
  const refund: unknown = res.locals[REFUND];
  if (typeof refund !== "function") return;
  try {
    await (refund as () => Promise<void>)();
  } catch (err) {
    req.log?.warn({ err }, "Rate limit refund failed");
  }
}

/**
 * Keyed hash so Redis keys don't hold email addresses. A plain hash could be reversed by
 * hashing a list of candidate emails; without the secret that isn't possible.
 */
export function hashKeyPart(value: string, secret: string): string {
  return createHmac("sha256", secret).update(value).digest("hex").slice(0, 32);
}
