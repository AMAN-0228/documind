import type { CookieOptions, Response } from "express";

export const SESSION_COOKIE = "dm_session";

export interface CookieConfig {
  /** True in production; browsers won't send Secure cookies over plain http in local dev. */
  secure: boolean;
}

function baseOptions(config: CookieConfig): CookieOptions {
  return { httpOnly: true, sameSite: "lax", secure: config.secure, path: "/" };
}

export function setSessionCookie(res: Response, config: CookieConfig, token: string, expiresAt: Date): void {
  res.cookie(SESSION_COOKIE, token, { ...baseOptions(config), maxAge: Math.max(0, expiresAt.getTime() - Date.now()) });
}

export function clearSessionCookie(res: Response, config: CookieConfig): void {
  res.clearCookie(SESSION_COOKIE, baseOptions(config));
}
