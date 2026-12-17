import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

const ok = async () => {};
const fail = async () => {
  throw new Error("down");
};

describe("GET /health", () => {
  it("returns 200 when database and redis are up", async () => {
    const res = await request(createApp({ health: { database: ok, redis: ok } })).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", database: "ok", redis: "ok" });
  });

  it("returns 503 and names the failing dependency", async () => {
    const res = await request(createApp({ health: { database: ok, redis: fail } })).get("/health");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "degraded", database: "ok", redis: "down" });
  });
});

describe("GET /health timeout", () => {
  it("reports a hung dependency as down instead of hanging", async () => {
    const hang = () => new Promise<void>(() => {});
    const res = await request(createApp({ health: { database: hang, redis: ok } })).get("/health");
    expect(res.status).toBe(503);
    expect(res.body.database).toBe("down");
  }, 5_000);
});

describe("unknown routes and bad input", () => {
  const app = createApp({ health: { database: ok, redis: ok } });

  it("returns a JSON 404", async () => {
    const res = await request(app).get("/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("returns 400 for malformed JSON", async () => {
    const res = await request(app).post("/nope").set("content-type", "application/json").send("{bad");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });
});
