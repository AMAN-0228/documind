import type { Request, RequestHandler } from "express";
import { unauthorized } from "../../lib/errors.ts";
import type { SessionService } from "../../modules/auth/session.service.ts";
import { clearSessionCookie, SESSION_COOKIE, setSessionCookie, type CookieConfig } from "../cookies.ts";

/**
 * Resolves the session cookie and sets `req.auth`. Protected routes scope every query by
 * `req.auth.workspaceId`, never by a workspace ID from the request.
 */
export function requireAuth(sessions: SessionService, cookies: CookieConfig): RequestHandler {
  return async (req, res, next) => {
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token !== "string" || token === "") throw unauthorized();

    const session = await sessions.resolve(token);
    if (!session) {
      clearSessionCookie(res, cookies);
      throw unauthorized();
    }
    if (session.renewedExpiresAt) setSessionCookie(res, cookies, token, session.renewedExpiresAt);

    req.auth = { userId: session.userId, workspaceId: session.workspaceId, sessionId: session.sessionId };
    next();
  };
}

/** For handlers behind requireAuth; throws instead of returning undefined so callers needn't check. */
export function getAuth(req: Request): NonNullable<Request["auth"]> {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
