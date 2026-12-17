import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp, type AppDeps } from "./app.ts";
import { createTestContext } from "../testing/fakes.ts";

const ok = async () => {};

/** Real auth wiring with in-memory fakes; only the health checks vary in these tests. */
function appWith(health: AppDeps["health"]) {
  const base = createTestContext();
  return createApp({ ...base.deps, health });
}
const fail = async () => {
  throw new Error("down");
};

describe("GET /health", () => {
  it("returns 200 when database and redis are up", async () => {
    const res = await request(appWith({ database: ok, redis: ok })).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", database: "ok", redis: "ok" });
  });

  it("returns 503 and names the failing dependency", async () => {
    const res = await request(appWith({ database: ok, redis: fail })).get("/health");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "degraded", database: "ok", redis: "down" });
  });
});

describe("GET /health timeout", () => {
  it("reports a hung dependency as down instead of hanging", async () => {
    const hang = () => new Promise<void>(() => {});
    const res = await request(appWith({ database: hang, redis: ok })).get("/health");
    expect(res.status).toBe(503);
    expect(res.body.database).toBe("down");
  }, 5_000);
});

describe("unknown routes and bad input", () => {
  const app = appWith({ database: ok, redis: ok });

  // Deny by default: unknown routes sit behind requireAuth, so without a session they are 401
  // (which also hides which routes exist). The 404 with a session is tested in documents.routes.test.ts.
  it("returns a JSON 401 for an unknown route without a session", async () => {
    const res = await request(app).get("/nope");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("returns 400 for malformed JSON", async () => {
    const res = await request(app).post("/nope").set("content-type", "application/json").send("{bad");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });
});
