import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTestRedis } from "../../testing/integration.ts";
import { createRedisRateLimiter } from "./rate-limit.ts";

const redis = createTestRedis();
const limiter = createRedisRateLimiter(redis);

beforeEach(async () => {
  await redis.flushdb();
});
afterAll(async () => {
  await redis.quit();
});

describe("Redis rate limiter (real Redis)", () => {
  it("counts hits in a window that expires", async () => {
    expect(await limiter.hit("rl:test:a", 900)).toMatchObject({ count: 1 });
    const second = await limiter.hit("rl:test:a", 900);
    expect(second.count).toBe(2);
    expect(second.resetInSec).toBeGreaterThan(890);
    expect(second.resetInSec).toBeLessThanOrEqual(900);
    expect(await redis.ttl("rl:test:a")).toBeGreaterThan(0);
  });

  it("doesn't extend the window on later hits (fixed window)", async () => {
    await limiter.hit("rl:test:b", 900);
    await redis.expire("rl:test:b", 5);
    await limiter.hit("rl:test:b", 900);
    expect(await redis.ttl("rl:test:b")).toBeLessThanOrEqual(5);
  });

  it("refund takes one hit back and keeps the TTL", async () => {
    await limiter.hit("rl:test:c", 900);
    await limiter.hit("rl:test:c", 900);
    await limiter.refund("rl:test:c");
    expect(await redis.get("rl:test:c")).toBe("1");
    expect(await redis.ttl("rl:test:c")).toBeGreaterThan(0);
  });

  it("refund never creates a key, so an expired window can't turn into a permanent -1", async () => {
    await limiter.refund("rl:test:missing");
    expect(await redis.exists("rl:test:missing")).toBe(0);
  });
});
