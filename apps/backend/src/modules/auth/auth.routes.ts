import { Router, type Request, type RequestHandler } from "express";
import { clearSessionCookie, SESSION_COOKIE, setSessionCookie, type CookieConfig } from "../../http/cookies.ts";
import { isUnforwardedFromTrustedProxy, rateLimitIdentity } from "../../http/client-ip.ts";
import { getAuth } from "../../http/middleware/require-auth.ts";
import { hashKeyPart, rateLimit, refundRateLimit, type RateLimiter, type RateLimitRule } from "../../http/middleware/rate-limit.ts";
import { loginSchema, registerSchema } from "./auth.schemas.ts";
import type { AuthService } from "./auth.service.ts";
import type { SessionService } from "./session.service.ts";

const WINDOW_SEC = 15 * 60;

/** IPv4 address, or the IPv6 /64, that this request is rate-limited under. */
function clientIp(req: Request): string {
  return rateLimitIdentity(req.ip);
}

/** Best-effort email from the raw body, normalized like the schema. Runs before validation. */
function bodyEmail(req: Request): string | null {
  const email: unknown = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === "string" ? email.trim().toLowerCase() : null;
}

/**
 * Login and register share one budget: 10 per IP + email (slows guessing one account's password)
 * and 50 per IP (slows one client spraying many emails) per 15 minutes. A successful login is
 * refunded, so only failures count; every register attempt counts, since each success creates
 * an account. See D-34.
 */
export function authRateLimitRules(keySecret: string): RateLimitRule[] {
  let warnedUnforwarded = false;
  return [
    {
      name: "auth-ip",
      limit: 50,
      windowSec: WINDOW_SEC,
      key: (req) => {
        // Logged once per process: without X-Forwarded-For all proxied users share one bucket.
        if (!warnedUnforwarded && isUnforwardedFromTrustedProxy(req)) {
          warnedUnforwarded = true;
          req.log?.warn(
            "Auth request from a trusted proxy (TRUST_PROXY) without X-Forwarded-For: all such clients share one " +
              "rate-limit bucket. Expected for local curl; in production the proxy must set X-Forwarded-For (flows/auth.md).",
          );
        }
        return clientIp(req);
      },
    },
    {
      name: "auth-ip-email",
      limit: 10,
      windowSec: WINDOW_SEC,
      key: (req) => {
        const email = bodyEmail(req);
        return email ? `${clientIp(req)}:${hashKeyPart(email, keySecret)}` : null;
      },
    },
  ];
}

export interface AuthRouterDeps {
  auth: AuthService;
  sessions: SessionService;
  rateLimiter: RateLimiter;
  rateLimitSecret: string;
  requireAuth: RequestHandler;
  cookies: CookieConfig;
}

export function authRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const limit = rateLimit(deps.rateLimiter, authRateLimitRules(deps.rateLimitSecret));

  router.post("/auth/register", limit, async (req, res) => {
    const input = registerSchema.parse(req.body);
    const { user, token, expiresAt } = await deps.auth.register(input);
    setSessionCookie(res, deps.cookies, token, expiresAt);
    res.status(201).json({ user });
  });

  router.post("/auth/login", limit, async (req, res) => {
    const input = loginSchema.parse(req.body);
    const { user, token, expiresAt } = await deps.auth.login(input);
    await refundRateLimit(req, res);
    setSessionCookie(res, deps.cookies, token, expiresAt);
    res.status(200).json({ user });
  });

  // Not behind requireAuth: logging out with a missing or stale cookie is still a success.
  router.post("/auth/logout", async (req, res) => {
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token === "string" && token !== "") await deps.sessions.revoke(token);
    clearSessionCookie(res, deps.cookies);
    res.status(204).end();
  });

  router.get("/auth/me", deps.requireAuth, async (req, res) => {
    const { user, workspace } = await deps.auth.me(getAuth(req).userId);
    res.json({ user, workspace });
  });

  return router;
}
