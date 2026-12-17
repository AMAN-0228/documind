import { beforeEach, describe, expect, it } from "vitest";
import { InMemoryAuthRepository } from "../../testing/fakes.ts";
import { hashToken, SessionService } from "./session.service.ts";

const DAY = 24 * 60 * 60 * 1000;

describe("SessionService", () => {
  let now: Date;
  let repo: InMemoryAuthRepository;
  let sessions: SessionService;
  let userId: string;

  beforeEach(async () => {
    now = new Date("2026-12-17T10:00:00Z");
    repo = new InMemoryAuthRepository(() => now);
    sessions = new SessionService(repo, { ttlDays: 7, now: () => now });
    const { record } = sessions.newSession();
    const user = await repo.registerUser({ email: "a@example.com", passwordHash: "x", name: "A", workspaceName: "A's workspace", session: record });
    userId = user.id;
    repo.sessions = []; // start each test with only the sessions it creates
  });

  it("stores only the SHA-256 of a 32-byte token", async () => {
    const { token } = await sessions.create(userId);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(repo.sessions).toHaveLength(1);
    expect(repo.sessions[0]?.tokenHash).toBe(hashToken(token));
    expect(repo.sessions[0]?.tokenHash).not.toContain(token);
  });

  it("resolves a valid session to the user's workspace", async () => {
    const { token } = await sessions.create(userId);
    const resolved = await sessions.resolve(token);
    expect(resolved).toMatchObject({ userId, workspaceId: repo.workspaces[0]?.id });
    expect(resolved?.renewedExpiresAt).toBeUndefined();
  });

  it("rejects and deletes an expired session", async () => {
    const { token } = await sessions.create(userId);
    now = new Date(now.getTime() + 7 * DAY + 1);
    expect(await sessions.resolve(token)).toBeNull();
    expect(repo.sessions).toHaveLength(0);
  });

  it("rejects an unknown token", async () => {
    expect(await sessions.resolve("nope")).toBeNull();
  });

  it("extends expiry only when last seen more than a day ago", async () => {
    const { token, expiresAt } = await sessions.create(userId);

    now = new Date(now.getTime() + 12 * 60 * 60 * 1000);
    expect((await sessions.resolve(token))?.renewedExpiresAt).toBeUndefined();
    expect(repo.sessions[0]?.expiresAt).toEqual(expiresAt);

    now = new Date(now.getTime() + DAY);
    const renewed = await sessions.resolve(token);
    expect(renewed?.renewedExpiresAt).toEqual(new Date(now.getTime() + 7 * DAY));
    expect(repo.sessions[0]?.expiresAt).toEqual(renewed?.renewedExpiresAt);
    expect(repo.sessions[0]?.lastSeenAt).toEqual(now);
  });

  it("revoke deletes the session", async () => {
    const { token } = await sessions.create(userId);
    await sessions.revoke(token);
    expect(await sessions.resolve(token)).toBeNull();
  });
});
