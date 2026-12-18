import { isIP } from "node:net";
import { z } from "zod";

/**
 * All configuration is read and validated once at startup.
 * The process refuses to start with a clear message if anything is missing or invalid.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  APP_ORIGIN: z.url(),
  // Which peers may set X-Forwarded-For (the client IP used for rate limiting). See parseTrustProxy.
  TRUST_PROXY: z
    .string()
    .default("loopback")
    .transform((value, ctx) => {
      try {
        return parseTrustProxy(value);
      } catch (error) {
        ctx.addIssue({ code: "custom", message: (error as Error).message });
        return z.NEVER;
      }
    }),

  DATABASE_URL: z.string().startsWith("postgres"),
  REDIS_URL: z.string().startsWith("redis"),

  STORAGE_DIR: z.string().min(1).default("./storage"),

  EMBEDDING_PROVIDER: z.enum(["ollama", "gemini"]),
  EMBEDDING_MODEL: z.string().min(1),
  // Must match the vector(768) column in the schema (D-22).
  EMBEDDING_DIMENSIONS: z.coerce.number().int().refine((n) => n === 768, {
    message: "EMBEDDING_DIMENSIONS must be 768 to match document_chunks.embedding vector(768)",
  }),
  OLLAMA_BASE_URL: z.url().default("http://localhost:11434"),
  GEMINI_API_KEY: z.string().optional().default(""),
  // Chat model (D-42). Any Gemini text model id works; checked at the first question. Flash-Lite is
  // the default because gemini-3.8-flash took 74–120 s or timed out on the free tier (18 Dec 2026).
  GEMINI_MODEL: z.string().min(1).default("gemini-3.5-flash-lite"),

  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(7),
  // HMAC key for the email part of rate-limit keys, so Redis keys can't be matched against a list of emails.
  RATE_LIMIT_SECRET: z.string().min(32, { message: "RATE_LIMIT_SECRET must be at least 32 characters" }),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(20),
  MAX_DOCUMENTS_PER_USER: z.coerce.number().int().positive().default(50),
});

export type Env = z.infer<typeof EnvSchema>;

/** Express's `trust proxy` value: a list of addresses/subnets, or a number of proxy hops. */
export type TrustProxy = string[] | number;

const TRUST_PROXY_PRESETS = new Set(["loopback", "linklocal", "uniquelocal"]);

/**
 * Parses TRUST_PROXY into a value for Express's `trust proxy` setting.
 * - A comma-separated list of IPs, CIDR subnets and Express presets (loopback, linklocal,
 *   uniquelocal), e.g. "loopback, 10.0.0.0/8". X-Forwarded-For is honored only from these peers.
 * - A whole number of proxy hops, e.g. "1" (one proxy in front, whatever its address). Only safe
 *   when every request really passes through that many proxies; "0" trusts no one.
 * "true" (trust everyone) is refused: any client could then choose its own IP and dodge rate limits.
 */
export function parseTrustProxy(raw: string): TrustProxy {
  const value = raw.trim();
  if (/^\d+$/.test(value)) return Number(value);
  if (/^(true|false)$/i.test(value)) {
    throw new Error('TRUST_PROXY must list proxy addresses or a hop count; "true"/"false" are not accepted');
  }
  const entries = value.split(",").map((entry) => entry.trim());
  for (const entry of entries) {
    if (!isTrustEntry(entry)) throw new Error(`TRUST_PROXY has an invalid entry: "${entry}"`);
  }
  return entries;
}

function isTrustEntry(entry: string): boolean {
  if (TRUST_PROXY_PRESETS.has(entry)) return true;
  const [address = "", prefix, extra] = entry.split("/");
  const version = isIP(address);
  if (!version || extra !== undefined) return false;
  if (prefix === undefined) return true;
  if (!/^\d+$/.test(prefix)) return false;
  return Number(prefix) <= (version === 4 ? 32 : 128);
}

/** The placeholder in .env.example; fine for development, refused in production. */
export const EXAMPLE_RATE_LIMIT_SECRET = "dev-only-rate-limit-secret-change-me-0000";

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  const env = result.data;
  if (env.NODE_ENV === "production" && env.RATE_LIMIT_SECRET === EXAMPLE_RATE_LIMIT_SECRET) {
    throw new Error("Invalid environment configuration:\n  - RATE_LIMIT_SECRET is still the value from .env.example");
  }
  if (env.EMBEDDING_PROVIDER === "gemini" && !env.GEMINI_API_KEY) {
    throw new Error("Invalid environment configuration:\n  - GEMINI_API_KEY is required when EMBEDDING_PROVIDER=gemini");
  }
  return env;
}

let cached: Env | undefined;

/** Lazily parsed so tests can import modules without a full environment. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
