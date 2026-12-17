import type { RequestHandler } from "express";
import { forbidden } from "../../lib/errors.ts";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defense on top of SameSite=Lax: a state-changing request that carries an Origin header
 * must come from the app's own origin. Requests without Origin (curl, server-to-server) pass;
 * browsers always send Origin on cross-site POSTs.
 */
export function originCheck(appOrigin: string): RequestHandler {
  const allowed = new URL(appOrigin).origin;
  return (req, _res, next) => {
    const origin = req.get("origin");
    if (!SAFE_METHODS.has(req.method) && origin !== undefined && origin !== allowed) {
      throw forbidden();
    }
    next();
  };
}
