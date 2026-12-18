/** Vector size of document_chunks.embedding (D-22). */
export const EMBEDDING_DIMENSIONS = 768;

/**
 * Turns text into vectors. Chunks and questions must use the same provider and model (D-22).
 * Implementations apply the model's own document/query prompt format.
 */
export interface EmbeddingProvider {
  /** Recorded on each document; retrieval only uses documents indexed with the configured model. */
  readonly model: string;
  readonly dimensions: number;
  /** One vector per text, in order. */
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

/**
 * An embedding call failed. `retryable` errors (service unreachable, timeout, 5xx) are worth
 * another attempt; the others (bad request, wrong vector size) will fail the same way again.
 */
export class EmbeddingError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "EmbeddingError";
  }
}

/** Throws a non-retryable EmbeddingError unless there are `count` vectors of `dimensions` finite numbers. */
export function assertVectors(vectors: unknown, count: number, dimensions: number): asserts vectors is number[][] {
  if (!Array.isArray(vectors) || vectors.length !== count) {
    throw new EmbeddingError(`Expected ${count} embeddings, got ${Array.isArray(vectors) ? vectors.length : "none"}`, false);
  }
  for (const vector of vectors) {
    if (!Array.isArray(vector) || vector.length !== dimensions) {
      throw new EmbeddingError(
        `Expected ${dimensions} dimensions, got ${Array.isArray(vector) ? vector.length : "a non-array"}`,
        false,
      );
    }
    if (!vector.every((x) => typeof x === "number" && Number.isFinite(x))) {
      throw new EmbeddingError("Embedding contains a non-numeric value", false);
    }
  }
}

/** pgvector's text input format, e.g. "[0.1,0.2,0.3]". */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}
