import type { Response } from "express";

/** Server-sent events over a POST response (flows/rag-chat.md, "SSE protocol"). */
export function startSse(res: Response): void {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  // Stops nginx-style proxies from buffering the stream.
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
}

/** True if the client is still there to receive events. */
export function isOpen(res: Response): boolean {
  return !res.writableEnded && !res.destroyed;
}

/** Writes one event. JSON never contains a raw line break, so `data` is always a single line. */
export function sendEvent(res: Response, event: string, data: unknown): boolean {
  if (!isOpen(res)) return false;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  return true;
}

/**
 * Writes an SSE comment every `intervalMs` so proxies and browsers don't drop a connection that is
 * quiet while the model thinks. Returns a function that stops it.
 */
export function startHeartbeat(res: Response, intervalMs = 15_000): () => void {
  const timer = setInterval(() => {
    if (isOpen(res)) res.write(": ping\n\n");
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
