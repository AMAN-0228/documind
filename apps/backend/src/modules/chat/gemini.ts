import { ApiError, GoogleGenAI, type GenerateContentParameters, type GenerateContentResponse } from "@google/genai";
import { LlmError, type LlmProvider } from "./llm-provider.ts";

/** The part of the SDK client used here; narrow so tests can fake it (never a real call in tests). */
export interface GeminiClient {
  models: {
    generateContentStream(params: GenerateContentParameters): Promise<AsyncIterable<GenerateContentResponse>>;
  };
}

export interface GeminiOptions {
  apiKey: string;
  /** GEMINI_MODEL, e.g. gemini-3.8-flash (D-42). */
  model: string;
  /** Upper bound for one answer, start to end. */
  timeoutMs?: number;
  client?: GeminiClient;
}

/**
 * Gemini generation (D-09, D-42) through the official SDK, streamed.
 * - No automatic retries (`attempts: 1`): during a live chat a 429 is reported as LLM_BUSY at once
 *   rather than retried silently for up to a minute (flows/rag-chat.md, "Errors").
 * - The request is aborted when the client disconnects or after `timeoutMs`. Aborting stops the
 *   stream on our side; Google may still bill tokens it already generated.
 * - Only answer text is forwarded; "thought" parts of thinking models are skipped.
 */
export function createGeminiLlmProvider(options: GeminiOptions): LlmProvider {
  const client: GeminiClient =
    options.client ?? new GoogleGenAI({ apiKey: options.apiKey, httpOptions: { retryOptions: { attempts: 1 } } });
  const timeoutMs = options.timeoutMs ?? 120_000;

  return {
    model: options.model,
    async *stream({ system, messages, signal }) {
      const abortSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
      try {
        const stream = await client.models.generateContentStream({
          model: options.model,
          contents: messages.map((message) => ({
            role: message.role === "assistant" ? "model" : "user",
            parts: [{ text: message.content }],
          })),
          config: { systemInstruction: system, temperature: 0.2, abortSignal },
        });
        for await (const chunk of stream) {
          const text = answerText(chunk);
          if (text) yield text;
        }
      } catch (error) {
        throw toLlmError(error, signal);
      }
    },
  };
}

function answerText(chunk: GenerateContentResponse): string {
  const parts = chunk.candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((part) => typeof part.text === "string" && !part.thought)
    .map((part) => part.text)
    .join("");
}

/** 429 (quota) and 503 (overloaded) are "busy, try again"; everything else is a plain failure. */
export function toLlmError(error: unknown, clientSignal?: AbortSignal): LlmError {
  if (error instanceof LlmError) return error;
  if (clientSignal?.aborted) return new LlmError("Generation aborted: client disconnected", "LLM_ERROR", { cause: error });
  if (error instanceof ApiError || hasStatus(error)) {
    const status = (error as { status: number }).status;
    if (status === 429 || status === 503) return new LlmError(`Gemini is busy (HTTP ${status})`, "LLM_BUSY", { cause: error });
    return new LlmError(`Gemini request failed (HTTP ${status})`, "LLM_ERROR", { cause: error });
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return new LlmError("Gemini did not finish in time", "LLM_ERROR", { cause: error });
  }
  return new LlmError("Gemini request failed", "LLM_ERROR", { cause: error });
}

function hasStatus(error: unknown): boolean {
  return typeof error === "object" && error !== null && typeof (error as { status?: unknown }).status === "number";
}
