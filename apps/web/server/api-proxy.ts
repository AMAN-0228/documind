import http, { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";

/**
 * Forwards `/api/*` to the Express API with the `/api` prefix removed (D-25, D-44).
 *
 * Why not `next.config` rewrites: they pass the client's own `X-Forwarded-For` through unchanged
 * (measured 18 Dec 2026), and the API trusts this proxy, so a browser could pick the IP its login
 * attempts are rate-limited under. Here the header is always the TCP peer's address, overwriting
 * whatever the client sent (flows/auth.md, "Client IP").
 *
 * Bodies stream both ways (uploads, SSE answers). If the browser goes away, the upstream request is
 * destroyed, so the API sees the disconnect and stops generating.
 */
export const API_PREFIX = "/api";

/** Hop-by-hop headers (RFC 9110 §7.6.1) and headers this proxy sets itself. */
const DROP_REQUEST = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
  "forwarded",
]);
const DROP_RESPONSE = new Set(["connection", "keep-alive", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);

/** True for `/api`, `/api/...` and `/api?...`; not for `/apis`. */
export function isApiPath(url: string): boolean {
  return url === API_PREFIX || url.startsWith(`${API_PREFIX}/`) || url.startsWith(`${API_PREFIX}?`);
}

/** The socket's address, with IPv4-mapped IPv6 (`::ffff:1.2.3.4`) shown as plain IPv4. */
export function clientIp(req: IncomingMessage): string {
  const address = req.socket.remoteAddress ?? "";
  return address.startsWith("::ffff:") && address.includes(".") ? address.slice("::ffff:".length) : address;
}

function forwardHeaders(req: IncomingMessage, upstream: URL): IncomingHttpHeaders {
  const headers: IncomingHttpHeaders = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined && !DROP_REQUEST.has(name)) headers[name] = value;
  }
  headers.host = upstream.host;
  headers["x-forwarded-for"] = clientIp(req);
  headers["x-forwarded-proto"] = (req.socket as { encrypted?: boolean }).encrypted ? "https" : "http";
  if (req.headers.host) headers["x-forwarded-host"] = req.headers.host;
  return headers;
}

function sendBadGateway(res: ServerResponse) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(502, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { code: "API_UNAVAILABLE", message: "The server is not reachable right now" } }));
}

/**
 * The upstream path: the request path without `/api`, always starting with a single "/".
 * Never resolved as a URL against the API's address: `//evil.example/x` (or `/\evil.example`) would
 * be protocol-relative and replace the host, sending the user's cookies elsewhere.
 */
export function upstreamPath(url: string): string {
  const rest = url.slice(API_PREFIX.length);
  return `/${rest.replace(/^[/\\]+/, "")}`;
}

export function createApiProxy(apiUrl: string) {
  const base = new URL(apiUrl);
  const client = base.protocol === "https:" ? https : http;
  const basePath = base.pathname.replace(/\/+$/, "");

  return function proxy(req: IncomingMessage, res: ServerResponse): void {
    const upstreamReq = client.request(
      {
        protocol: base.protocol,
        hostname: base.hostname,
        port: base.port || undefined,
        path: `${basePath}${upstreamPath(req.url ?? API_PREFIX)}`,
        method: req.method,
        headers: forwardHeaders(req, base),
      },
      (upstreamRes) => {
        const headers: Record<string, string | string[]> = {};
        for (const [name, value] of Object.entries(upstreamRes.headers)) {
          if (value !== undefined && !DROP_RESPONSE.has(name)) headers[name] = value;
        }
        res.writeHead(upstreamRes.statusCode ?? 502, headers);
        res.flushHeaders();
        upstreamRes.pipe(res);
        upstreamRes.on("error", () => res.destroy());
      },
    );
    upstreamReq.on("error", () => sendBadGateway(res));

    // The browser left (closed tab, aborted fetch) before the answer finished: tell the API.
    res.on("close", () => {
      if (!res.writableFinished) upstreamReq.destroy();
    });
    req.pipe(upstreamReq);
  };
}
