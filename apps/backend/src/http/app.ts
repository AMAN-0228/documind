import cookieParser from "cookie-parser";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { TrustProxy } from "../config/env.ts";
import { logger } from "../lib/logger.ts";
import { authRouter } from "../modules/auth/auth.routes.ts";
import type { AuthService } from "../modules/auth/auth.service.ts";
import type { SessionService } from "../modules/auth/session.service.ts";
import { conversationsRouter } from "../modules/chat/conversations.routes.ts";
import type { ConversationsService } from "../modules/chat/conversations.service.ts";
import { documentsRouter } from "../modules/documents/documents.routes.ts";
import type { DocumentsService } from "../modules/documents/documents.service.ts";
import type { CookieConfig } from "./cookies.ts";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.ts";
import { originCheck } from "./middleware/origin-check.ts";
import type { RateLimiter } from "./middleware/rate-limit.ts";
import { requireAuth } from "./middleware/require-auth.ts";
import { healthRouter, type HealthChecks } from "./routes/health.ts";

export interface AppDeps {
  config: {
    /** The browser-facing origin (Next.js). Non-GET requests from any other Origin get 403. */
    appOrigin: string;
    cookies: CookieConfig;
    /** HMAC key for rate-limit keys (RATE_LIMIT_SECRET). */
    rateLimitSecret: string;
    /** Express `trust proxy`: peers allowed to set X-Forwarded-For (TRUST_PROXY). */
    trustProxy: TrustProxy;
  };
  health: HealthChecks;
  auth: {
    service: AuthService;
    sessions: SessionService;
    rateLimiter: RateLimiter;
  };
  documents: {
    service: DocumentsService;
    /** MAX_UPLOAD_MB in bytes. */
    maxUploadBytes: number;
  };
  conversations: {
    service: ConversationsService;
    /** Counts questions per user (the same Redis limiter as auth). */
    rateLimiter: RateLimiter;
    questionsPerMinute?: number;
  };
}

/**
 * Builds the Express app from injected dependencies so tests can run it without real infrastructure.
 * Public routes are mounted first; everything after `app.use(authenticated)` requires a session,
 * so a new router can't be left public by forgetting requireAuth.
 */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  // The API sits behind the Next.js proxy (D-25). X-Forwarded-For is honored only from the peers in
  // TRUST_PROXY (default loopback: same host), so a direct client can't spoof its IP for rate limiting.
  app.set("trust proxy", deps.config.trustProxy);

  app.use(helmet());
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === "/health" } }));
  app.use(originCheck(deps.config.appOrigin));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.use(healthRouter(deps.health));

  const authenticated = requireAuth(deps.auth.sessions, deps.config.cookies);
  app.use(
    authRouter({
      auth: deps.auth.service,
      sessions: deps.auth.sessions,
      rateLimiter: deps.auth.rateLimiter,
      rateLimitSecret: deps.config.rateLimitSecret,
      requireAuth: authenticated,
      cookies: deps.config.cookies,
    }),
  );

  // ---- Deny by default: every route below requires a session. ----
  app.use(authenticated);
  app.use(documentsRouter({ documents: deps.documents.service, maxUploadBytes: deps.documents.maxUploadBytes }));
  app.use(
    conversationsRouter({
      conversations: deps.conversations.service,
      rateLimiter: deps.conversations.rateLimiter,
      questionsPerMinute: deps.conversations.questionsPerMinute,
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
