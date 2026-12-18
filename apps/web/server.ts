import http from "node:http";
import next from "next";
import { CLIENT_IP_HEADER } from "./lib/client-ip-header.ts";
import { clientIp, createApiProxy, isApiPath } from "./server/api-proxy.ts";

/**
 * Serves the Next.js app and proxies `/api/*` to the Express API (D-25, D-44). A custom server
 * because only it sees the browser's socket address (see server/api-proxy.ts).
 */
const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT ?? 3000);
const apiUrl = process.env.API_URL ?? "http://localhost:4000";

// `dir` makes it work from any working directory (e.g. `node apps/web/server.ts` from the repo root).
const app = next({ dev, dir: import.meta.dirname });
const handle = app.getRequestHandler();
const proxy = createApiProxy(apiUrl);

await app.prepare();

http
  .createServer((req, res) => {
    if (isApiPath(req.url ?? "/")) {
      proxy(req, res);
      return;
    }
    req.headers[CLIENT_IP_HEADER] = clientIp(req);
    void handle(req, res);
  })
  .listen(port, () => {
    console.log(`DocuMind web on http://localhost:${port} (API ${apiUrl})`);
  });
