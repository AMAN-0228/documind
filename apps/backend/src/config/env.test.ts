import { describe, expect, it } from "vitest";
import { EXAMPLE_RATE_LIMIT_SECRET, parseEnv } from "./env.ts";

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
