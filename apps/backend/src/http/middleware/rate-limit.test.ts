import request from "supertest";
import { describe, expect, it } from "vitest";
import { createTestContext } from "../../testing/fakes.ts";
import { createApp } from "../app.ts";
import { createRedisRateLimiter, type RateLimitRedis } from "./rate-limit.ts";

type ExecResult = [Error | null, unknown][] | null;

/** Fakes the MULTI chain: each command returns the chain; exec returns what the test scripts. */
function fakeRedis(exec: () => Promise<ExecResult>): RateLimitRedis {
  const chain = { set: () => chain, incr: () => chain, ttl: () => chain, exec };
  // Cast: only the chain methods createRedisRateLimiter calls are implemented.
  return { multi: () => chain } as unknown as RateLimitRedis;
}

const never = () => new Promise<ExecResult>(() => {});

describe("createRedisRateLimiter", () => {
  it("reads the count and remaining TTL from the MULTI results", async () => {
    const limiter = createRedisRateLimiter(fakeRedis(async () => [[null, "OK"], [null, 3], [null, 880]]));
    expect(await limiter.hit("k", 900)).toEqual({ count: 3, resetInSec: 880 });
  });

  it("rejects instead of hanging when Redis never answers", async () => {
    const limiter = createRedisRateLimiter(fakeRedis(never), { timeoutMs: 50 });
    await expect(limiter.hit("k", 900)).rejects.toThrow(/timed out/);
  });

  it("propagates a command error", async () => {
    const limiter = createRedisRateLimiter(fakeRedis(async () => [[null, "OK"], [new Error("READONLY"), null], [null, 1]]));
    await expect(limiter.hit("k", 900)).rejects.toThrow("READONLY");
  });
});

describe("login when Redis is unreachable", () => {
  it("fails with 500 quickly instead of hanging", async () => {
    const { deps } = createTestContext();
    const app = createApp({ ...deps, auth: { ...deps.auth, rateLimiter: createRedisRateLimiter(fakeRedis(never), { timeoutMs: 50 }) } });

    const started = Date.now();
    const res = await request(app).post("/auth/login").send({ email: "ada@example.com", password: "whatever-123" });
    expect(res.status).toBe(500);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
