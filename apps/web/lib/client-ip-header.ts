/**
 * The custom server (server.ts) sets this request header to the browser's socket address before
 * Next.js handles a page, replacing any value the client sent. Server components forward it to the
 * API as `X-Forwarded-For`.
 */
export const CLIENT_IP_HEADER = "x-documind-client-ip";
