import { assertVectors, EmbeddingError, type EmbeddingProvider } from "./embedding-provider.ts";

export interface OllamaOptions {
  baseUrl: string;
  model: string;
  dimensions: number;
  /** Texts per request. */
  batchSize?: number;
  /** Per request. */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * Embeddings from a local Ollama server (`POST /api/embed`).
 *
 * embeddinggemma expects task prompts (model card): documents as "title: none | text: …" and
 * queries as "task: search result | query: …". Other models get the text as is.
 * `truncate: true` is a safety net: chunks are sized to ~500 estimated tokens (D-38), far inside
 * embeddinggemma's 2,048-token context, but an estimate can be wrong for unusual text (emoji, rare
 * scripts). Cutting the end of one such chunk is better than failing the whole document, and the
 * chunk overlap usually repeats what was cut.
 */
export function createOllamaEmbeddingProvider(options: OllamaOptions): EmbeddingProvider {
  const batchSize = options.batchSize ?? 32;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const doFetch = options.fetch ?? fetch;
  const url = new URL("/api/embed", options.baseUrl).toString();
  const isGemma = options.model.startsWith("embeddinggemma");
  const asDocument = (text: string) => (isGemma ? `title: none | text: ${text}` : text);
  const asQuery = (text: string) => (isGemma ? `task: search result | query: ${text}` : text);

  async function embed(input: string[]): Promise<number[][]> {
    let response: Response;
    try {
      response = await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: options.model, input, truncate: true }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut = (error as { name?: string } | null)?.name === "TimeoutError";
      throw new EmbeddingError(timedOut ? `Ollama timed out after ${timeoutMs} ms` : "Ollama is unreachable", true, {
        cause: error,
      });
    }

    if (!response.ok) {
      // Ollama puts a short reason in { error }. It never contains the input text.
      const detail = await response
        .json()
        .then((body: { error?: unknown }) => (typeof body.error === "string" ? body.error.slice(0, 200) : ""))
        .catch(() => "");
      // 404 is usually "model not pulled yet": an operator can fix that, so let the job retry.
      const retryable = response.status >= 500 || [404, 408, 429].includes(response.status);
      throw new EmbeddingError(`Ollama returned ${response.status}${detail ? `: ${detail}` : ""}`, retryable);
    }

    let body: { embeddings?: unknown };
    try {
      body = (await response.json()) as { embeddings?: unknown };
    } catch (error) {
      throw new EmbeddingError("Ollama returned invalid JSON", true, { cause: error });
    }
    assertVectors(body.embeddings, input.length, options.dimensions);
    return body.embeddings;
  }

  return {
    model: options.model,
    dimensions: options.dimensions,
    async embedDocuments(texts) {
      const vectors: number[][] = [];
      for (let i = 0; i < texts.length; i += batchSize) {
        vectors.push(...(await embed(texts.slice(i, i + batchSize).map(asDocument))));
      }
      return vectors;
    },
    async embedQuery(text) {
      const [vector] = await embed([asQuery(text)]);
      return vector!;
    },
  };
}
