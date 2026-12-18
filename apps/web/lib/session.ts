import "server-only";
import { cookies, headers } from "next/headers";
import { CLIENT_IP_HEADER } from "./client-ip-header.ts";
import type { User, Workspace } from "./types.ts";

const API_URL = process.env.API_URL ?? "http://localhost:4000";

export interface Session {
  user: User;
  workspace: Workspace;
}

/**
 * Asks the API who the browser's session cookie belongs to (`GET /auth/me`). Null on 401.
 * Runs in server components; the API is the only backend (no database access from Next.js).
 */
export async function getSession(): Promise<Session | null> {
  const cookie = (await cookies()).toString();
  if (!cookie.includes("dm_session=")) return null;
  const ip = (await headers()).get(CLIENT_IP_HEADER);
  const res = await fetch(`${API_URL}/auth/me`, {
    headers: { cookie, ...(ip ? { "x-forwarded-for": ip } : {}) },
    cache: "no-store",
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`Session check failed with HTTP ${res.status}`);
  return (await res.json()) as Session;
}
