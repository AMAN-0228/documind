import type { Env } from "../../config/env.ts";
import type { EmbeddingProvider } from "./embedding-provider.ts";
import { createOllamaEmbeddingProvider } from "./ollama.ts";

/** The configured provider. Gemini (hosted demo, D-22) isn't implemented yet. */
export function createEmbeddingProvider(env: Env): EmbeddingProvider {
  if (env.EMBEDDING_PROVIDER === "gemini") {
    throw new Error("EMBEDDING_PROVIDER=gemini is not implemented yet; use ollama (see docs/flows/upload-processing.md)");
  }
  return createOllamaEmbeddingProvider({
    baseUrl: env.OLLAMA_BASE_URL,
    model: env.EMBEDDING_MODEL,
    dimensions: env.EMBEDDING_DIMENSIONS,
  });
}
