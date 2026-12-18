import type { NextConfig } from "next";

/**
 * Security headers for pages (the API sets its own with helmet). No Content-Security-Policy yet:
 * Next.js needs per-request nonces for its inline scripts; listed under known limitations.
 */
const SECURITY_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
];

// `/api/*` is proxied by server.ts, not by rewrites: rewrites pass a client-sent X-Forwarded-For
// through unchanged (D-44).
const config: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default config;
