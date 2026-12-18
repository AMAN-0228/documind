import { ApiError, type GenerateContentParameters, type GenerateContentResponse } from "@google/genai";
import { describe, expect, it } from "vitest";
import { createGeminiLlmProvider, type GeminiClient } from "./gemini.ts";
import { LlmError } from "./llm-provider.ts";

const response = (parts: { text?: string; thought?: boolean }[]) =>
  ({ candidates: [{ content: { role: "model", parts } }] }) as unknown as GenerateContentResponse;

function fakeClient(chunks: GenerateContentResponse[] | Error, onCall?: (params: GenerateContentParameters) => void): GeminiClient {
  return {
    models: {
      async generateContentStream(params) {
        onCall?.(params);
        if (chunks instanceof Error) throw chunks;
        return (async function* () {
          for (const c of chunks) yield c;
        })();
      },
    },
  };
}

async function collect(stream: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const text of stream) out.push(text);
  return out;
}

const request = (signal = new AbortController().signal) => ({
  system: "rules",
  messages: [
    { role: "user" as const, content: "hi" },
    { role: "assistant" as const, content: "hello" },
    { role: "user" as const, content: "question" },
  ],
  signal,
});

describe("Gemini provider", () => {
  it("sends the system prompt separately, maps roles, and passes an abort signal", async () => {
    let params: GenerateContentParameters | undefined;
    const llm = createGeminiLlmProvider({ apiKey: "k", model: "gemini-test", client: fakeClient([], (p) => (params = p)) });
    await collect(llm.stream(request()));
    expect(params!.model).toBe("gemini-test");
    expect(params!.contents).toEqual([
      { role: "user", parts: [{ text: "hi" }] },
      { role: "model", parts: [{ text: "hello" }] },
      { role: "user", parts: [{ text: "question" }] },
    ]);
    expect(params!.config?.systemInstruction).toBe("rules");
    expect(params!.config?.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it("streams answer text and skips thought parts", async () => {
    const llm = createGeminiLlmProvider({
      apiKey: "k",
      model: "m",
      client: fakeClient([response([{ text: "thinking…", thought: true }]), response([{ text: "Hello " }]), response([{ text: "[S1]" }]), response([])]),
    });
    expect(await collect(llm.stream(request()))).toEqual(["Hello ", "[S1]"]);
  });

  it.each([
    [429, "LLM_BUSY"],
    [503, "LLM_BUSY"],
    [400, "LLM_ERROR"],
    [500, "LLM_ERROR"],
  ])("turns HTTP %i into %s", async (status, code) => {
    const llm = createGeminiLlmProvider({ apiKey: "k", model: "m", client: fakeClient(new ApiError({ message: "x", status })) });
    const error = await collect(llm.stream(request())).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).code).toBe(code);
  });

  it("aborts the request when the client disconnects", async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const client: GeminiClient = {
      models: {
        async generateContentStream(params) {
          seen = params.config!.abortSignal!;
          return (async function* () {
            yield response([{ text: "partial" }]);
            await new Promise((_, reject) => {
              if (seen!.aborted) reject(seen!.reason);
              seen!.addEventListener("abort", () => reject(seen!.reason));
            });
          })();
        },
      },
    };
    const llm = createGeminiLlmProvider({ apiKey: "k", model: "m", client });
    const out: string[] = [];
    const run = (async () => {
      for await (const text of llm.stream(request(controller.signal))) {
        out.push(text);
        controller.abort();
      }
    })();
    const error = await run.catch((e: unknown) => e);
    expect(out).toEqual(["partial"]);
    expect(seen!.aborted).toBe(true);
    expect(error).toBeInstanceOf(LlmError);
  });

  it("gives up after the timeout", async () => {
    const client: GeminiClient = {
      models: {
        async generateContentStream(params) {
          const signal = params.config!.abortSignal!;
          return (async function* (): AsyncGenerator<GenerateContentResponse> {
            await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
          })();
        },
      },
    };
    const llm = createGeminiLlmProvider({ apiKey: "k", model: "m", client, timeoutMs: 20 });
    const error = await collect(llm.stream(request())).catch((e: unknown) => e);
    expect((error as LlmError).message).toMatch(/in time/);
  });
});
