import { pino } from "pino";

const isTest = process.env.NODE_ENV === "test";
const isDev = process.env.NODE_ENV !== "production" && !isTest;

/**
 * Structured JSON logger. Never log file contents, passwords, session tokens or API keys.
 */
export const logger = pino({
  level: isTest ? "silent" : (process.env.LOG_LEVEL ?? "info"),
  redact: {
    paths: ["req.headers.cookie", "req.headers.authorization", 'res.headers["set-cookie"]', "*.password", "*.token"],
    censor: "[redacted]",
  },
  ...(isDev ? { transport: { target: "pino-pretty", options: { singleLine: true } } } : {}),
});
