import { Router } from "express";
import { withTimeout } from "../../lib/timeout.ts";

export interface HealthChecks {
  database: () => Promise<void>;
  redis: () => Promise<void>;
}

const PROBE_TIMEOUT_MS = 2_000;

/** Runs a check with a timeout so a hung dependency cannot hang the health endpoint. */
async function probe(check: () => Promise<void>): Promise<"ok" | "down"> {
  try {
    await withTimeout(check(), PROBE_TIMEOUT_MS, "health probe");
    return "ok";
  } catch {
    return "down";
  }
}

/** GET /health — 200 when PostgreSQL and Redis respond, 503 otherwise. */
export function healthRouter(checks: HealthChecks): Router {
  const router = Router();
  router.get("/health", async (_req, res) => {
    const [database, redis] = await Promise.all([probe(checks.database), probe(checks.redis)]);
    const healthy = database === "ok" && redis === "ok";
    res.status(healthy ? 200 : 503).json({ status: healthy ? "ok" : "degraded", database, redis });
  });
  return router;
}
