// @vitest-environment node
import http, { type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createApiProxy, isApiPath } from "./api-proxy.ts";

interface Seen {
  method?: string;
  url?: string;
  headers: IncomingHttpHeaders;
  body: string;
}

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

async function listen(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** An upstream that records the request and answers with `respond`. */
async function upstream(respond: (req: http.IncomingMessage, res: http.ServerResponse) => void = (_, res) => res.end("ok")) {
  const seen: Seen[] = [];
  const url = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      respond(req, res);
    });
  });
  return { url, seen };
}

async function proxyTo(apiUrl: string) {
  const proxy = createApiProxy(apiUrl);
  return listen((req, res) => proxy(req, res));
}

describe("isApiPath", () => {
  it.each([
    ["/api", true],
    ["/api/auth/me", true],
    ["/api?x=1", true],
    ["/apis", false],
    ["/apiary/x", false],
    ["/documents", false],
  ])("%s → %s", (url, expected) => {
    expect(isApiPath(url)).toBe(expected);
  });
});

describe("API proxy", () => {
  it("strips /api, keeps the query and forwards method, body and cookies", async () => {
    const api = await upstream();
    const web = await proxyTo(api.url);
    const res = await fetch(`${web}/api/auth/login?x=1`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "dm_session=abc", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: "a@example.com" }),
    });
    expect(res.status).toBe(200);
    expect(api.seen[0]).toMatchObject({ method: "POST", url: "/auth/login?x=1", body: '{"email":"a@example.com"}' });
    expect(api.seen[0]!.headers).toMatchObject({ cookie: "dm_session=abc", origin: "http://localhost:3000" });
  });

  it("overwrites X-Forwarded-For with the socket address, whatever the client sent", async () => {
    const api = await upstream();
    const web = await proxyTo(api.url);
    await fetch(`${web}/api/auth/login`, {
      method: "POST",
      headers: { "x-forwarded-for": "6.6.6.6, 7.7.7.7", "x-real-ip": "6.6.6.6", forwarded: "for=6.6.6.6" },
    });
    expect(api.seen[0]!.headers["x-forwarded-for"]).toBe("127.0.0.1");
    expect(api.seen[0]!.headers["x-real-ip"]).toBeUndefined();
    expect(api.seen[0]!.headers.forwarded).toBeUndefined();
  });

  it("passes status codes and every Set-Cookie header back", async () => {
    const api = await upstream((_, res) => {
      res.writeHead(401, { "content-type": "application/json", "set-cookie": ["a=1; HttpOnly", "b=2"] });
      res.end('{"error":{"code":"UNAUTHENTICATED"}}');
    });
    const web = await proxyTo(api.url);
    const res = await fetch(`${web}/api/auth/me`);
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie()).toEqual(["a=1; HttpOnly", "b=2"]);
    expect(await res.json()).toEqual({ error: { code: "UNAUTHENTICATED" } });
  });

  it("streams the response as it arrives (SSE)", async () => {
    let finish!: () => void;
    const api = await listen((_, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("event: token\ndata: {\"text\":\"Hel\"}\n\n");
      finish = () => res.end("event: done\ndata: {}\n\n");
    });
    const web = await proxyTo(api);
    const res = await fetch(`${web}/api/conversations/x/messages`, { method: "POST" });
    const reader = res.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain("Hel");
    finish();
    let rest = "";
    for (let r = await reader.read(); !r.done; r = await reader.read()) rest += new TextDecoder().decode(r.value);
    expect(rest).toContain("event: done");
  });

  it("closes the upstream request when the browser goes away", async () => {
    let upstreamClosed!: () => void;
    const closed = new Promise<void>((r) => (upstreamClosed = r));
    const api = await listen((req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(": ping\n\n");
      res.on("close", upstreamClosed);
    });
    const web = await proxyTo(api);
    const controller = new AbortController();
    const res = await fetch(`${web}/api/conversations/x/messages`, { method: "POST", signal: controller.signal });
    await res.body!.getReader().read();
    controller.abort();
    await expect(closed).resolves.toBeUndefined();
  });

  it("answers 502 JSON when the API is down", async () => {
    const web = await proxyTo("http://127.0.0.1:1");
    const res = await fetch(`${web}/api/documents`);
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: { code: "API_UNAVAILABLE" } });
  });
});
