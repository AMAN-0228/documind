import cookieParser from "cookie-parser";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { logger } from "../lib/logger.ts";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.ts";
import { healthRouter, type HealthChecks } from "./routes/health.ts";

export interface AppDeps {
  health: HealthChecks;
}

/**
 * Builds the Express app from injected dependencies so tests can run it without real infrastructure.
 * Feature routers (auth, documents, chat) are mounted here as each implementation step lands.
 */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // behind the Next.js proxy (D-25)

  app.use(helmet());
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === "/health" } }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.use(healthRouter(deps.health));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
