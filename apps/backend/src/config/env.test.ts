import { describe, expect, it } from "vitest";
import { EXAMPLE_RATE_LIMIT_SECRET, parseEnv, parseTrustProxy } from "./env.ts";

const base = {
  APP_ORIGIN: "http://localhost:3000",
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
  EMBEDDING_PROVIDER: "ollama",
  EMBEDDING_MODEL: "embeddinggemma",
  EMBEDDING_DIMENSIONS: "768",
  RATE_LIMIT_SECRET: "a-test-secret-that-is-at-least-32-chars",
};

describe("parseEnv", () => {
  it("applies defaults for a minimal valid config", () => {
    const env = parseEnv(base);
    expect(env.API_PORT).toBe(4000);
    expect(env.MAX_UPLOAD_MB).toBe(20);
    expect(env.TRUST_PROXY).toEqual(["loopback"]);
  });

  it("reports an invalid TRUST_PROXY", () => {
    expect(() => parseEnv({ ...base, TRUST_PROXY: "10.0.0.0/33" })).toThrow(/TRUST_PROXY.*invalid entry/);
  });

  it("rejects dimensions that do not match the vector column", () => {
    expect(() => parseEnv({ ...base, EMBEDDING_DIMENSIONS: "1024" })).toThrow(/must be 768/);
  });

  it("requires a Gemini key when Gemini embeddings are selected", () => {
    expect(() => parseEnv({ ...base, EMBEDDING_PROVIDER: "gemini", EMBEDDING_MODEL: "gemini-embedding-001" })).toThrow(
      /GEMINI_API_KEY/,
    );
  });

  it("requires a rate-limit secret of at least 32 characters", () => {
    expect(() => parseEnv({ ...base, RATE_LIMIT_SECRET: undefined })).toThrow(/RATE_LIMIT_SECRET/);
    expect(() => parseEnv({ ...base, RATE_LIMIT_SECRET: "too-short" })).toThrow(/at least 32/);
  });

  it("accepts the example rate-limit secret in development but not in production", () => {
    expect(() => parseEnv({ ...base, RATE_LIMIT_SECRET: EXAMPLE_RATE_LIMIT_SECRET })).not.toThrow();
    expect(() => parseEnv({ ...base, NODE_ENV: "production", RATE_LIMIT_SECRET: EXAMPLE_RATE_LIMIT_SECRET })).toThrow(
      /still the value from \.env\.example/,
    );
  });

  it("lists every missing variable", () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL[\s\S]*REDIS_URL/);
  });
});

describe("parseTrustProxy", () => {
  it("accepts presets, IPs and CIDR subnets as a list", () => {
    expect(parseTrustProxy("loopback")).toEqual(["loopback"]);
    expect(parseTrustProxy(" loopback, 10.0.0.0/8 ,172.16.0.1, fd00::/8, ::1 ")).toEqual([
      "loopback",
      "10.0.0.0/8",
      "172.16.0.1",
      "fd00::/8",
      "::1",
    ]);
    expect(parseTrustProxy("uniquelocal,linklocal")).toEqual(["uniquelocal", "linklocal"]);
  });

  it("accepts a hop count", () => {
    expect(parseTrustProxy("1")).toBe(1);
    expect(parseTrustProxy("0")).toBe(0);
  });

  it("refuses trusting everyone", () => {
    expect(() => parseTrustProxy("true")).toThrow(/not accepted/);
    expect(() => parseTrustProxy("FALSE")).toThrow(/not accepted/);
  });

  it("refuses malformed entries", () => {
    for (const bad of ["", "10.0.0.0/33", "fd00::/129", "10.0.0.0/8/1", "10.0.0/8", "localhost", "10.0.0.0/x", "1.5", "loopback,"]) {
      expect(() => parseTrustProxy(bad), bad).toThrow(/invalid entry/);
    }
  });
});
