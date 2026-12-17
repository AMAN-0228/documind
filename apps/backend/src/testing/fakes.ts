import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { createApp, type AppDeps } from "../http/app.ts";
import type { RateLimiter } from "../http/middleware/rate-limit.ts";
import type { AuthRepository, AuthUser, NewSession } from "../modules/auth/auth.repository.ts";
import { EmailTakenError } from "../modules/auth/auth.repository.ts";
import { AuthService } from "../modules/auth/auth.service.ts";
import { SessionService } from "../modules/auth/session.service.ts";

interface FakeUser extends AuthUser {
  passwordHash: string;
}
interface FakeWorkspace {
  id: string;
  name: string;
  createdBy: string;
  type: "PERSONAL";
}
interface FakeSession extends NewSession {
  id: string;
  userId: string;
  lastSeenAt: Date;
}

/** In-memory AuthRepository with the same observable behavior as the Prisma one (unique email, cascade-free). */
export class InMemoryAuthRepository implements AuthRepository {
  users: FakeUser[] = [];
  workspaces: FakeWorkspace[] = [];
  sessions: FakeSession[] = [];

  constructor(private readonly now: () => Date) {}

  async registerUser(input: Parameters<AuthRepository["registerUser"]>[0]) {
    if (this.users.some((u) => u.email === input.email)) throw new EmailTakenError();
    const user: FakeUser = { id: randomUUID(), email: input.email, name: input.name, passwordHash: input.passwordHash };
    this.users.push(user);
    this.workspaces.push({ id: randomUUID(), name: input.workspaceName, createdBy: user.id, type: "PERSONAL" });
    await this.createSession(user.id, input.session);
    return { id: user.id, email: user.email, name: user.name };
  }

  async findUserByEmail(email: string) {
    const user = this.users.find((u) => u.email === email);
    return user ? { ...user } : null;
  }

  async findUserWithWorkspace(userId: string) {
    const user = this.users.find((u) => u.id === userId);
    const workspace = this.workspaces.find((w) => w.createdBy === userId);
    if (!user || !workspace) return null;
    return { user: { id: user.id, email: user.email, name: user.name }, workspace: { id: workspace.id, name: workspace.name } };
  }

  async createSession(userId: string, session: NewSession) {
    this.sessions.push({ id: randomUUID(), userId, lastSeenAt: this.now(), ...session });
  }

  async findSessionByTokenHash(tokenHash: string) {
    const session = this.sessions.find((s) => s.tokenHash === tokenHash);
    if (!session) return null;
    const workspace = this.workspaces.find((w) => w.createdBy === session.userId);
    return {
      id: session.id,
      userId: session.userId,
      expiresAt: session.expiresAt,
      lastSeenAt: session.lastSeenAt,
      workspace: workspace ? { id: workspace.id, name: workspace.name } : null,
    };
  }

  async extendSession(sessionId: string, expiresAt: Date, lastSeenAt: Date) {
    const session = this.sessions.find((s) => s.id === sessionId);
    if (session) Object.assign(session, { expiresAt, lastSeenAt });
  }

  async deleteSession(sessionId: string) {
    this.sessions = this.sessions.filter((s) => s.id !== sessionId);
  }

  async deleteSessionByTokenHash(tokenHash: string) {
    this.sessions = this.sessions.filter((s) => s.tokenHash !== tokenHash);
  }
}

/** Fixed-window counter in memory; windows never expire, which is what short tests want. */
export class InMemoryRateLimiter implements RateLimiter {
  counts = new Map<string, number>();

  async hit(key: string, windowSec: number) {
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return { count, resetInSec: windowSec };
  }

  async refund(key: string) {
    const count = this.counts.get(key);
    if (count !== undefined) this.counts.set(key, count - 1);
  }
}

export const TEST_ORIGIN = "http://localhost:3000";
export const TEST_RATE_LIMIT_SECRET = "test-rate-limit-secret-0123456789abcdef";

export interface TestContext {
  app: Express;
  /** The dependencies the app was built with, for tests that build a variant. */
  deps: AppDeps;
  repo: InMemoryAuthRepository;
  limiter: InMemoryRateLimiter;
  clock: { now: Date; advanceDays(days: number): void };
}

export function createTestContext(options: { secureCookies?: boolean; ttlDays?: number } = {}): TestContext {
  const clock = {
    now: new Date(),
    advanceDays(days: number) {
      this.now = new Date(this.now.getTime() + days * 24 * 60 * 60 * 1000);
    },
  };
  const now = () => clock.now;
  const repo = new InMemoryAuthRepository(now);
  const sessions = new SessionService(repo, { ttlDays: options.ttlDays ?? 7, now });
  const limiter = new InMemoryRateLimiter();
  const ok = async () => {};
  const deps: AppDeps = {
    config: { appOrigin: TEST_ORIGIN, cookies: { secure: options.secureCookies ?? false }, rateLimitSecret: TEST_RATE_LIMIT_SECRET },
    health: { database: ok, redis: ok },
    auth: { service: new AuthService(repo, sessions), sessions, rateLimiter: limiter },
  };
  return { app: createApp(deps), deps, repo, limiter, clock };
}
