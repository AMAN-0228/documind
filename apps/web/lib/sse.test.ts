import { describe, expect, it } from "vitest";
import { readSse, type SseEvent } from "./sse.ts";

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  for await (const e of readSse(stream)) events.push(e);
  return events;
}

describe("readSse", () => {
  it("reads named events", async () => {
    expect(await collect(streamOf('event: token\ndata: {"text":"Hi"}\n\nevent: done\ndata: {}\n\n'))).toEqual([
      { event: "token", data: '{"text":"Hi"}' },
      { event: "done", data: "{}" },
    ]);
  });

  it("joins events split across chunks, even mid-line", async () => {
    expect(await collect(streamOf("event: to", 'ken\ndata: {"te', 'xt":"a"}\n', "\n"))).toEqual([{ event: "token", data: '{"text":"a"}' }]);
  });

  it("handles CRLF, including a CRLF split between chunks", async () => {
    expect(await collect(streamOf("event: done\r", "\ndata: {}\r\n\r\n"))).toEqual([{ event: "done", data: "{}" }]);
  });

  it("skips comments (heartbeats) and defaults the event name", async () => {
    expect(await collect(streamOf(": ping\n\ndata: x\n\n"))).toEqual([{ event: "message", data: "x" }]);
  });

  it("joins multi-line data with newlines", async () => {
    expect(await collect(streamOf("data: a\ndata: b\n\n"))).toEqual([{ event: "message", data: "a\nb" }]);
  });

  it("drops an unfinished event at the end of the stream", async () => {
    expect(await collect(streamOf("event: token\ndata: x\n"))).toEqual([]);
  });

  it("decodes multi-byte characters split across chunks", async () => {
    const bytes = new TextEncoder().encode("data: héllo — 日本\n\n");
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (const b of bytes) c.enqueue(new Uint8Array([b]));
        c.close();
      },
    });
    expect(await collect(stream)).toEqual([{ event: "message", data: "héllo — 日本" }]);
  });
});
