import { describe, expect, it } from "vitest";
import { assertVectors, EmbeddingError, toVectorLiteral } from "./embedding-provider.ts";
import { createOllamaEmbeddingProvider } from "./ollama.ts";

const DIMS = 4;

interface Call {
  url: string;
  body: { model: string; input: string[]; truncate: boolean };
}

function fakeFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const call = { url, body: JSON.parse(init.body as string) as Call["body"] };
    calls.push(call);
    return respond(call);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const vectorsFor = (call: Call) =>
  Response.json({ embeddings: call.body.input.map((_, i) => Array.from({ length: DIMS }, () => i)) });

function provider(fetch: typeof globalThis.fetch, overrides: Partial<Parameters<typeof createOllamaEmbeddingProvider>[0]> = {}) {
  return createOllamaEmbeddingProvider({
    baseUrl: "http://ollama.test:11434",
    model: "embeddinggemma",
    dimensions: DIMS,
    fetch,
    ...overrides,
  });
}

async function embeddingError(promise: Promise<unknown>): Promise<EmbeddingError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(EmbeddingError);
  return error as EmbeddingError;
}

describe("Ollama embedding provider", () => {
  it("posts to /api/embed with embeddinggemma's document prompt and truncation as a safety net", async () => {
    const { fetch, calls } = fakeFetch(vectorsFor);
    const vectors = await provider(fetch).embedDocuments(["first chunk", "second chunk"]);
    expect(vectors).toHaveLength(2);
    expect(calls[0]!.url).toBe("http://ollama.test:11434/api/embed");
    expect(calls[0]!.body).toEqual({
      model: "embeddinggemma",
      input: ["title: none | text: first chunk", "title: none | text: second chunk"],
      truncate: true,
    });
  });

  it("uses the query prompt for questions", async () => {
    const { fetch, calls } = fakeFetch(vectorsFor);
    await provider(fetch).embedQuery("what is it?");
    expect(calls[0]!.body.input).toEqual(["task: search result | query: what is it?"]);
  });

  it("sends other models' text unchanged", async () => {
    const { fetch, calls } = fakeFetch(vectorsFor);
    await provider(fetch, { model: "nomic-embed-text" }).embedDocuments(["plain"]);
    expect(calls[0]!.body.input).toEqual(["plain"]);
  });

  it("batches requests and keeps vectors in order", async () => {
    let next = 0;
    const { fetch, calls } = fakeFetch((call) =>
      Response.json({ embeddings: call.body.input.map(() => Array.from({ length: DIMS }, () => next++)) }),
    );
    const vectors = await provider(fetch, { batchSize: 2 }).embedDocuments(["a", "b", "c", "d", "e"]);
    expect(calls.map((c) => c.body.input.length)).toEqual([2, 2, 1]);
    expect(vectors.map((v) => v[0])).toEqual([0, 4, 8, 12, 16]);
  });

  it("rejects vectors of the wrong size as not retryable", async () => {
    const { fetch } = fakeFetch(() => Response.json({ embeddings: [[1, 2, 3]] }));
    const error = await embeddingError(provider(fetch).embedDocuments(["x"]));
    expect(error.retryable).toBe(false);
    expect(error.message).toMatch(/4 dimensions/);
  });

  it("treats unreachable, timeouts and 5xx as retryable", async () => {
    const down = fakeFetch(() => Promise.reject(new TypeError("fetch failed")));
    expect((await embeddingError(provider(down.fetch).embedDocuments(["x"]))).retryable).toBe(true);

    const slow = fakeFetch(() => new Promise<Response>(() => {}));
    const slowFetch = (async (url: string, init: RequestInit) => {
      void slow.fetch(url, init);
      return new Promise((_, reject) =>
        init.signal!.addEventListener("abort", () => reject(init.signal!.reason as Error)),
      );
    }) as unknown as typeof globalThis.fetch;
    const timeout = await embeddingError(provider(slowFetch, { timeoutMs: 10 }).embedDocuments(["x"]));
    expect(timeout.retryable).toBe(true);
    expect(timeout.message).toMatch(/timed out/);

    const broken = fakeFetch(() => Response.json({ error: "boom" }, { status: 500 }));
    const error = await embeddingError(provider(broken.fetch).embedDocuments(["x"]));
    expect(error.retryable).toBe(true);
    expect(error.message).toBe("Ollama returned 500: boom");
  });

  it("treats a missing model as retryable and a bad request as not", async () => {
    const missing = fakeFetch(() => Response.json({ error: 'model "embeddinggemma" not found' }, { status: 404 }));
    expect((await embeddingError(provider(missing.fetch).embedDocuments(["x"]))).retryable).toBe(true);
    const tooLong = fakeFetch(() => Response.json({ error: "input length exceeds context" }, { status: 400 }));
    expect((await embeddingError(provider(tooLong.fetch).embedDocuments(["x"]))).retryable).toBe(false);
  });
});

describe("assertVectors", () => {
  it("rejects a wrong count or non-finite numbers", () => {
    expect(() => assertVectors([[1, 2]], 2, 2)).toThrow(/Expected 2 embeddings, got 1/);
    expect(() => assertVectors([[1, Number.NaN]], 1, 2)).toThrow(/non-numeric/);
    expect(() => assertVectors(undefined, 1, 2)).toThrow(/got none/);
  });
});

describe("toVectorLiteral", () => {
  it("formats pgvector text input", () => {
    expect(toVectorLiteral([0.5, -1, 2e-7])).toBe("[0.5,-1,2e-7]");
  });
});
