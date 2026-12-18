import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api.ts";
import { askQuestion, type AnswerHandlers } from "./chat-stream.ts";

function sseResponse(body: string, init: ResponseInit = {}) {
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" }, ...init });
}

function recorder() {
  const calls: Array<[string, unknown]> = [];
  const handlers: AnswerHandlers = {
    onMessage: (v) => calls.push(["message", v]),
    onToken: (v) => calls.push(["token", v]),
    onCitations: (v) => calls.push(["citations", v]),
    onDone: () => calls.push(["done", null]),
    onError: (v) => calls.push(["error", v]),
  };
  return { calls, handlers };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("askQuestion", () => {
  it("posts the question and dispatches each event", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      sseResponse(
        'event: message\ndata: {"userMessageId":"u","assistantMessageId":"a"}\n\n' +
          ': ping\n\n' +
          'event: token\ndata: {"text":"Hi"}\n\n' +
          'event: citations\ndata: [{"label":"S1"}]\n\n' +
          "event: done\ndata: {}\n\n",
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { calls, handlers } = recorder();
    await askQuestion("c1", "What?", handlers);
    expect(fetchMock).toHaveBeenCalledWith("/api/conversations/c1/messages", expect.objectContaining({ method: "POST", body: '{"content":"What?"}' }));
    expect(calls).toEqual([
      ["message", { userMessageId: "u", assistantMessageId: "a" }],
      ["token", "Hi"],
      ["citations", [{ label: "S1" }]],
      ["done", null],
    ]);
  });

  it("reports the API's error event", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse('event: error\ndata: {"code":"LLM_BUSY","message":"busy"}\n\n')));
    const { calls, handlers } = recorder();
    await askQuestion("c1", "q", handlers);
    expect(calls).toEqual([["error", { code: "LLM_BUSY", message: "busy" }]]);
  });

  it("treats a stream that ends without done as an error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse('event: token\ndata: {"text":"Hal"}\n\n')));
    const { calls, handlers } = recorder();
    await askQuestion("c1", "q", handlers);
    expect(calls.at(-1)?.[0]).toBe("error");
    expect(calls.at(-1)?.[1]).toMatchObject({ code: "STREAM_ENDED" });
  });

  it("throws ApiError with Retry-After when the question is refused (429 JSON)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response('{"error":{"code":"RATE_LIMITED","message":"Too many questions"}}', {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "42" },
        }),
      ),
    );
    const { handlers } = recorder();
    const error = await askQuestion("c1", "q", handlers).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, code: "RATE_LIMITED", message: "Too many questions", retryAfter: 42 });
  });
});
