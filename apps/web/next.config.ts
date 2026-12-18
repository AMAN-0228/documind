import type { NextConfig } from "next";

// `/api/*` is proxied by server.ts, not by rewrites: rewrites pass a client-sent X-Forwarded-For
// through unchanged (D-44).
const config: NextConfig = {
  poweredByHeader: false,
};

export default config;
