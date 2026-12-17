import { createHash, randomBytes } from "node:crypto";
import type { AuthRepository, NewSession } from "./auth.repository.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Sliding expiry is written at most once per day per session, not on every request. */
const EXTEND_AFTER_MS = DAY_MS;

export interface ResolvedSession {
  sessionId: string;
  userId: string;
  workspaceId: string;
  /** Set when the expiry was extended; the cookie must be re-issued with the new lifetime. */
  renewedExpiresAt?: Date;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class SessionService {
  private readonly ttlMs: number;
  private readonly now: () => Date;

  constructor(
    private readonly repo: AuthRepository,
    options: { ttlDays: number; now?: () => Date },
  ) {
    this.ttlMs = options.ttlDays * DAY_MS;
    this.now = options.now ?? (() => new Date());
  }

  /** A new random token and the hashed form that goes into the database. The raw token only ever goes into the cookie. */
  newSession(): { token: string; record: NewSession } {
    const token = randomBytes(32).toString("base64url");
    return { token, record: { tokenHash: hashToken(token), expiresAt: new Date(this.now().getTime() + this.ttlMs) } };
  }

  async create(userId: string): Promise<{ token: string; expiresAt: Date }> {
    const { token, record } = this.newSession();
    await this.repo.createSession(userId, record);
    return { token, expiresAt: record.expiresAt };
  }

  /** Returns null for unknown, expired or workspace-less sessions. Expired sessions are deleted when seen. */
  async resolve(token: string): Promise<ResolvedSession | null> {
    const session = await this.repo.findSessionByTokenHash(hashToken(token));
    if (!session) return null;

    const now = this.now();
    if (session.expiresAt.getTime() <= now.getTime()) {
      await this.repo.deleteSession(session.id);
      return null;
    }
    // Every user gets a workspace at registration; a missing one means broken data, so don't authenticate.
    if (!session.workspace) return null;

    const resolved: ResolvedSession = { sessionId: session.id, userId: session.userId, workspaceId: session.workspace.id };
    if (now.getTime() - session.lastSeenAt.getTime() > EXTEND_AFTER_MS) {
      const expiresAt = new Date(now.getTime() + this.ttlMs);
      await this.repo.extendSession(session.id, expiresAt, now);
      resolved.renewedExpiresAt = expiresAt;
    }
    return resolved;
  }

  async revoke(token: string): Promise<void> {
    await this.repo.deleteSessionByTokenHash(hashToken(token));
  }
}
