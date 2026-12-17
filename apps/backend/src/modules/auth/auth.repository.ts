import type { Db } from "../../lib/prisma.ts";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthWorkspace {
  id: string;
  name: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  expiresAt: Date;
  lastSeenAt: Date;
  workspace: AuthWorkspace | null;
}

export interface NewSession {
  tokenHash: string;
  expiresAt: Date;
}

export class EmailTakenError extends Error {
  constructor() {
    super("Email already registered");
    this.name = "EmailTakenError";
  }
}

/** The database operations auth needs. Kept narrow so services can be unit-tested with an in-memory fake. */
export interface AuthRepository {
  /** Creates user, personal workspace and first session in one transaction. Throws EmailTakenError on a duplicate email. */
  registerUser(input: {
    email: string;
    passwordHash: string;
    name: string;
    workspaceName: string;
    session: NewSession;
  }): Promise<AuthUser>;
  findUserByEmail(email: string): Promise<(AuthUser & { passwordHash: string }) | null>;
  findUserWithWorkspace(userId: string): Promise<{ user: AuthUser; workspace: AuthWorkspace } | null>;
  createSession(userId: string, session: NewSession): Promise<void>;
  /** Loads the session with the user's workspace in one query. */
  findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  extendSession(sessionId: string, expiresAt: Date, lastSeenAt: Date): Promise<void>;
  deleteSession(sessionId: string): Promise<void>;
  deleteSessionByTokenHash(tokenHash: string): Promise<void>;
}

const userSelect = { id: true, email: true, name: true } as const;

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";
}

export function createPrismaAuthRepository(db: Db): AuthRepository {
  return {
    async registerUser({ email, passwordHash, name, workspaceName, session }) {
      try {
        return await db.$transaction(async (tx) => {
          const user = await tx.user.create({ data: { email, passwordHash, name }, select: userSelect });
          await tx.workspace.create({ data: { createdBy: user.id, name: workspaceName, type: "PERSONAL" } });
          await tx.session.create({ data: { userId: user.id, ...session } });
          return user;
        });
      } catch (err) {
        // The unique constraint is the race-safe duplicate check; a lookup first could race another signup.
        if (isUniqueViolation(err)) throw new EmailTakenError();
        throw err;
      }
    },

    findUserByEmail(email) {
      return db.user.findUnique({ where: { email }, select: { ...userSelect, passwordHash: true } });
    },

    async findUserWithWorkspace(userId) {
      const row = await db.user.findUnique({
        where: { id: userId },
        select: { ...userSelect, workspace: { select: { id: true, name: true } } },
      });
      if (!row?.workspace) return null;
      const { workspace, ...user } = row;
      return { user, workspace };
    },

    async createSession(userId, session) {
      await db.session.create({ data: { userId, ...session } });
    },

    async findSessionByTokenHash(tokenHash) {
      const row = await db.session.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          lastSeenAt: true,
          user: { select: { workspace: { select: { id: true, name: true } } } },
        },
      });
      if (!row) return null;
      const { user, ...session } = row;
      return { ...session, workspace: user.workspace };
    },

    async extendSession(sessionId, expiresAt, lastSeenAt) {
      await db.session.updateMany({ where: { id: sessionId }, data: { expiresAt, lastSeenAt } });
    },

    // deleteMany so a concurrent delete (double logout, sweeper) is not an error.
    async deleteSession(sessionId) {
      await db.session.deleteMany({ where: { id: sessionId } });
    },

    async deleteSessionByTokenHash(tokenHash) {
      await db.session.deleteMany({ where: { tokenHash } });
    },
  };
}
