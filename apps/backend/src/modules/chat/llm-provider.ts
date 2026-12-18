/** One turn of the conversation sent to the model. */
export interface LlmMessage {
  role: "user" | "assistant";
  content: string;
}

export interface LlmRequest {
  /** System instructions (rules), kept apart from user content. */
  system: string;
  /** History then the current question, alternating and starting with "user". */
  messages: LlmMessage[];
  /** Aborted when the client disconnects; generation stops. */
  signal: AbortSignal;
}

/** Streams an answer. Chat only depends on this interface, so tests use a fake (never a real model). */
export interface LlmProvider {
  readonly model: string;
  /** Yields pieces of the answer text as they arrive. Throws LlmError on failure. */
  stream(request: LlmRequest): AsyncIterable<string>;
}

export type LlmErrorCode = "LLM_BUSY" | "LLM_ERROR";

/** A generation failure. LLM_BUSY: rate limited or overloaded, worth trying again shortly. */
export class LlmError extends Error {
  constructor(
    message: string,
    readonly code: LlmErrorCode,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "LlmError";
  }
}
