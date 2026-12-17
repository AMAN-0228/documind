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

  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(7),
  // HMAC key for the email part of rate-limit keys, so Redis keys can't be matched against a list of emails.
  RATE_LIMIT_SECRET: z.string().min(32, { message: "RATE_LIMIT_SECRET must be at least 32 characters" }),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(20),
  MAX_DOCUMENTS_PER_USER: z.coerce.number().int().positive().default(50),
});

export type Env = z.infer<typeof EnvSchema>;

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
