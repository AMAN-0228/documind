import request from "supertest";
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { hashKeyPart } from "../../http/middleware/rate-limit.ts";
import { createTestContext, TEST_ORIGIN, TEST_RATE_LIMIT_SECRET, type TestContext } from "../../testing/fakes.ts";

const ADA = { email: "Ada@Example.com ", password: "analytical-engine", name: "Ada" };

function setCookies(res: request.Response): string[] {
  const header = res.headers["set-cookie"] as unknown;
  return Array.isArray(header) ? (header as string[]) : [];
}

/** The `dm_session=...` pair from a response, ready for a Cookie header. */
function sessionCookie(res: request.Response): string {
  const cookie = setCookies(res).find((c) => c.startsWith("dm_session="));
  if (!cookie) throw new Error("no session cookie set");
  return cookie.split(";")[0] ?? "";
}

async function register(ctx: TestContext, body: object = ADA) {
  return request(ctx.app).post("/auth/register").send(body);
}

describe("POST /auth/register", () => {
  it("creates the user, exactly one workspace and a session", async () => {
    const ctx = createTestContext();
    const res = await register(ctx);

    expect(res.status).toBe(201);
    expect(res.body.user).toEqual({ id: expect.any(String), email: "ada@example.com", name: "Ada" });
    expect(ctx.repo.users).toHaveLength(1);
    expect(ctx.repo.workspaces).toEqual([
      { id: expect.any(String), name: "Ada's workspace", createdBy: res.body.user.id, type: "PERSONAL" },
    ]);
    expect(ctx.repo.sessions).toHaveLength(1);

    const me = await request(ctx.app).get("/auth/me").set("Cookie", sessionCookie(res));
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ user: res.body.user, workspace: { id: ctx.repo.workspaces[0]?.id, name: "Ada's workspace" } });
  });

  it("never returns the password hash", async () => {
    const res = await register(createTestContext());
    expect(JSON.stringify(res.body)).not.toContain("argon2");
  });

  it("returns 409 EMAIL_TAKEN for a duplicate email, case-insensitively", async () => {
    const ctx = createTestContext();
    await register(ctx);
    const res = await register(ctx, { ...ADA, email: "ADA@example.com" });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("EMAIL_TAKEN");
    expect(ctx.repo.workspaces).toHaveLength(1);
    expect(setCookies(res)).toHaveLength(0);
  });

  it("rejects a password shorter than 8 characters", async () => {
    const res = await register(createTestContext(), { ...ADA, password: "short" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("POST /auth/login", () => {
  it("logs in with the right password and sets a session cookie", async () => {
    const ctx = createTestContext();
    await register(ctx);
    const res = await request(ctx.app).post("/auth/login").send({ email: "ada@example.com", password: ADA.password });

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe("ada@example.com");
    const me = await request(ctx.app).get("/auth/me").set("Cookie", sessionCookie(res));
    expect(me.status).toBe(200);
  });

  it("gives identical 401s for a wrong password and an unknown email", async () => {
    const ctx = createTestContext();
    await register(ctx);
    const wrongPassword = await request(ctx.app).post("/auth/login").send({ email: ADA.email, password: "not-the-password" });
    const unknownEmail = await request(ctx.app).post("/auth/login").send({ email: "nobody@example.com", password: "not-the-password" });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
    expect(wrongPassword.body.error.code).toBe("INVALID_CREDENTIALS");
    expect(setCookies(wrongPassword)).toHaveLength(0);
    expect(setCookies(unknownEmail)).toHaveLength(0);
  });
});

describe("session cookie", () => {
  it("is httpOnly, SameSite=Lax, Path=/ and not Secure in development", async () => {
    const res = await register(createTestContext());
    const cookie = setCookies(res).find((c) => c.startsWith("dm_session="));
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Lax/);
    expect(cookie).toMatch(/; Path=\//);
    expect(cookie).toMatch(/; Max-Age=(604799|604800);/); // 7 days, rounded down by a few ms of elapsed time
    expect(cookie).not.toMatch(/; Secure/);
  });

  it("is Secure when configured for production", async () => {
    const res = await register(createTestContext({ secureCookies: true }));
    expect(setCookies(res).find((c) => c.startsWith("dm_session="))).toMatch(/; Secure/);
  });
});

describe("GET /auth/me and sessions", () => {
  it("returns 401 without a cookie", async () => {
    const res = await request(createTestContext().app).get("/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("returns 401 for a forged token", async () => {
    const res = await request(createTestContext().app).get("/auth/me").set("Cookie", "dm_session=forged");
    expect(res.status).toBe(401);
  });

  it("returns 401 for an expired session and deletes it", async () => {
    const ctx = createTestContext({ ttlDays: 7 });
    const cookie = sessionCookie(await register(ctx));
    ctx.clock.advanceDays(8);

    const res = await request(ctx.app).get("/auth/me").set("Cookie", cookie);
    expect(res.status).toBe(401);
    expect(ctx.repo.sessions).toHaveLength(0);
  });

  it("re-issues the cookie when sliding expiry extends the session", async () => {
    const ctx = createTestContext();
    const cookie = sessionCookie(await register(ctx));
    const before = ctx.repo.sessions[0]?.expiresAt;
    ctx.clock.advanceDays(2);

    const res = await request(ctx.app).get("/auth/me").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toBe(cookie);
    expect(ctx.repo.sessions[0]?.expiresAt.getTime()).toBeGreaterThan(before?.getTime() ?? Infinity);
  });
});

describe("POST /auth/logout", () => {
  it("deletes the session server-side and clears the cookie", async () => {
    const ctx = createTestContext();
    const cookie = sessionCookie(await register(ctx));

    const res = await request(ctx.app).post("/auth/logout").set("Cookie", cookie);
    expect(res.status).toBe(204);
    expect(ctx.repo.sessions).toHaveLength(0);
    expect(setCookies(res).find((c) => c.startsWith("dm_session="))).toMatch(/Expires=Thu, 01 Jan 1970/);

    // The old token no longer works even if a client kept it.
    const me = await request(ctx.app).get("/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(401);
  });

  it("returns 204 without a session", async () => {
    const res = await request(createTestContext().app).post("/auth/logout");
    expect(res.status).toBe(204);
  });
});

describe("Origin check", () => {
  it("rejects a state-changing request from another origin with 403", async () => {
    const ctx = createTestContext();
    const res = await request(ctx.app).post("/auth/register").set("Origin", "https://evil.example").send(ADA);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(ctx.repo.users).toHaveLength(0);
  });

  it("rejects an opaque 'null' origin", async () => {
    const res = await request(createTestContext().app).post("/auth/logout").set("Origin", "null");
    expect(res.status).toBe(403);
  });

  it("allows the app's own origin and requests without an Origin header", async () => {
    const ctx = createTestContext();
    expect((await request(ctx.app).post("/auth/register").set("Origin", TEST_ORIGIN).send(ADA)).status).toBe(201);
    expect((await request(ctx.app).post("/auth/logout")).status).toBe(204);
  });

  it("does not apply to GET requests", async () => {
    const res = await request(createTestContext().app).get("/health").set("Origin", "https://evil.example");
    expect(res.status).toBe(200);
  });
});

describe("rate limiting", () => {
  const login = (ctx: TestContext, email: string, ip = "203.0.113.1") =>
    request(ctx.app).post("/auth/login").set("X-Forwarded-For", ip).send({ email, password: "wrong-password" });

  it("returns 429 after 10 attempts for the same IP and email", async () => {
    const ctx = createTestContext();
    for (let i = 0; i < 10; i++) expect((await login(ctx, "ada@example.com")).status).toBe(401);

    const blocked = await login(ctx, "ADA@example.com"); // same account, different casing
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(blocked.headers["retry-after"]).toBe("900");

    // Other accounts from the same IP, and the same account from another IP, are unaffected.
    expect((await login(ctx, "grace@example.com")).status).toBe(401);
    expect((await login(ctx, "ada@example.com", "203.0.113.2")).status).toBe(401);
  });

  it("returns 429 after 50 attempts from one IP across many emails", async () => {
    const ctx = createTestContext();
    for (let i = 0; i < 50; i++) expect((await login(ctx, `user${i}@example.com`)).status).toBe(401);

    expect((await login(ctx, "fresh@example.com")).status).toBe(429);
    expect((await login(ctx, "fresh@example.com", "203.0.113.2")).status).toBe(401);
  }, 30_000);

  it("treats IPv6 addresses in one /64 as one client", async () => {
    const ctx = createTestContext();
    for (let i = 0; i < 10; i++) expect((await login(ctx, "ada@example.com", `2001:db8:1:2::${i + 1}`)).status).toBe(401);
    expect((await login(ctx, "ada@example.com", "2001:db8:1:2:abcd::99")).status).toBe(429);
    expect((await login(ctx, "ada@example.com", "2001:db8:1:3::1")).status).toBe(401); // another /64
  });

  it("does not count successful logins", async () => {
    const ctx = createTestContext();
    await register(ctx);
    const good = () =>
      request(ctx.app).post("/auth/login").set("X-Forwarded-For", "203.0.113.1").send({ email: ADA.email, password: ADA.password });
    for (let i = 0; i < 15; i++) expect((await good()).status).toBe(200);
  });

  it("still blocks after 10 failures even with successes in between", async () => {
    const ctx = createTestContext();
    await register(ctx);
    const good = () =>
      request(ctx.app).post("/auth/login").set("X-Forwarded-For", "203.0.113.1").send({ email: ADA.email, password: ADA.password });
    for (let i = 0; i < 9; i++) expect((await login(ctx, "ada@example.com")).status).toBe(401);
    expect((await good()).status).toBe(200);
    expect((await login(ctx, "ada@example.com")).status).toBe(401); // 10th failure
    expect((await login(ctx, "ada@example.com")).status).toBe(429);
    expect((await good()).status).toBe(429); // locked: the right password doesn't bypass the limit
  });

  it("keys emails with an HMAC, not the raw or plainly hashed email", async () => {
    const ctx = createTestContext();
    await login(ctx, "ada@example.com");
    const keys = [...ctx.limiter.counts.keys()].join(" ");
    const plainSha = createHash("sha256").update("ada@example.com").digest("hex").slice(0, 32);
    expect(keys).not.toContain("ada@");
    expect(keys).not.toContain(plainSha);
    expect(keys).toContain(hashKeyPart("ada@example.com", TEST_RATE_LIMIT_SECRET));
  });

  it("applies to register too", async () => {
    const ctx = createTestContext();
    for (let i = 0; i < 10; i++) await register(ctx);
    expect((await register(ctx)).status).toBe(429);
  });
});
