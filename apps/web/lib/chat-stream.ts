import { ApiError, toApiError } from "./api.ts";
import { readSse } from "./sse.ts";
import type { Citation } from "./types.ts";

export interface AnswerHandlers {
  onMessage(ids: { userMessageId: string; assistantMessageId: string }): void;
  onToken(text: string): void;
  onCitations(citations: Citation[]): void;
  onDone(): void;
  /** The API's error event (rag-chat.md): the partial answer is saved as FAILED. */
  onError(error: { code: string; message: string }): void;
}

/**
 * Asks a question and streams the answer (POST + SSE, flows/rag-chat.md). Throws ApiError when the
 * request is refused before the stream starts (404, 429, validation). A stream that ends without
 * `done` or `error` is reported as an error, so the UI never shows a half answer as finished.
 */
export async function askQuestion(conversationId: string, content: string, handlers: AnswerHandlers, signal?: AbortSignal): Promise<void> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({ content }),
    signal,
  });
  if (!res.ok) throw await toApiError(res);
  if (!res.body || !res.headers.get("content-type")?.includes("text/event-stream")) {
    throw new ApiError(res.status, "BAD_RESPONSE", "Unexpected response from the server.");
  }

  for await (const { event, data } of readSse(res.body)) {
    const payload: unknown = data ? JSON.parse(data) : {};
    switch (event) {
      case "message":
        handlers.onMessage(payload as { userMessageId: string; assistantMessageId: string });
        break;
      case "token":
        handlers.onToken((payload as { text: string }).text);
        break;
      case "citations":
        handlers.onCitations(payload as Citation[]);
        break;
      case "done":
        handlers.onDone();
        return;
      case "error":
        handlers.onError(payload as { code: string; message: string });
        return;
    }
  }
  handlers.onError({ code: "STREAM_ENDED", message: "The connection ended before the answer was finished." });
}
