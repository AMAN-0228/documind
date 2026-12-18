import { vi } from "vitest";

type Handler = (init: RequestInit | undefined, url: string) => Response | Promise<Response>;

/** Routes `fetch` by "METHOD /path" (query ignored). Unmatched calls fail the test loudly. */
export function mockFetch(routes: Record<string, Handler>) {
  const calls: Array<{ method: string; url: string; init?: RequestInit }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, url, init });
    const handler = routes[`${method} ${url.split("?")[0]}`];
    if (!handler) throw new Error(`Unexpected fetch: ${method} ${url}`);
    return handler(init, url);
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

export function sse(events: Array<[string, unknown]>) {
  const body = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}
