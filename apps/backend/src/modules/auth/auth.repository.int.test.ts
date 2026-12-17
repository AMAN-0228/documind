import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, resetDatabase } from "../../testing/integration.ts";
import { createPrismaAuthRepository, EmailTakenError } from "./auth.repository.ts";
import { hashToken } from "./session.service.ts";

const db = createTestDb();
const repo = createPrismaAuthRepository(db);
const session = (token: string) => ({ tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 86_400_000) });

beforeEach(() => resetDatabase(db));
afterAll(() => db.$disconnect());

describe("Prisma AuthRepository (real Postgres)", () => {
  it("registers a user with exactly one personal workspace and a session", async () => {
    const user = await repo.registerUser({
      email: "ada@example.com",
      passwordHash: "hash",
      name: "Ada",
      workspaceName: "Ada's workspace",
      session: session("t1"),
    });

    expect(await db.workspace.findMany({ where: { createdBy: user.id } })).toEqual([
      expect.objectContaining({ name: "Ada's workspace", type: "PERSONAL" }),
    ]);
    const found = await repo.findSessionByTokenHash(hashToken("t1"));
    expect(found).toMatchObject({ userId: user.id, workspace: { name: "Ada's workspace" } });
  });

  it("maps a duplicate email to EmailTakenError and rolls back the whole registration", async () => {
    const input = { email: "ada@example.com", passwordHash: "h", name: "Ada", workspaceName: "W" };
    await repo.registerUser({ ...input, session: session("t1") });
    await expect(repo.registerUser({ ...input, session: session("t2") })).rejects.toBeInstanceOf(EmailTakenError);

    expect(await db.user.count()).toBe(1);
    expect(await db.workspace.count()).toBe(1);
    expect(await repo.findSessionByTokenHash(hashToken("t2"))).toBeNull();
  });

  it("is rejected by the database for a non-lowercase email (check constraint)", async () => {
    await expect(
      repo.registerUser({ email: "Ada@Example.com", passwordHash: "h", name: "A", workspaceName: "W", session: session("t") }),
    ).rejects.toThrow();
    expect(await db.workspace.count()).toBe(0);
  });

  it("extends and deletes sessions", async () => {
    const user = await repo.registerUser({ email: "a@example.com", passwordHash: "h", name: "A", workspaceName: "W", session: session("t") });
    const found = await repo.findSessionByTokenHash(hashToken("t"));
    const later = new Date(Date.now() + 10 * 86_400_000);
    await repo.extendSession(found!.id, later, new Date());
    expect((await repo.findSessionByTokenHash(hashToken("t")))?.expiresAt).toEqual(later);

    await repo.deleteSessionByTokenHash(hashToken("t"));
    await repo.deleteSessionByTokenHash(hashToken("t")); // repeat is fine
    expect(await repo.findSessionByTokenHash(hashToken("t"))).toBeNull();
    expect(await repo.findUserWithWorkspace(user.id)).not.toBeNull();
  });
});
