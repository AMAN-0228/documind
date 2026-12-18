/** Browser-side calls to the API through the same-origin `/api` proxy (D-25). */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Seconds, from `Retry-After` on 429. */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const FALLBACK_MESSAGES: Record<number, string> = {
  401: "Your session has ended. Please log in again.",
  429: "Too many attempts. Please wait and try again.",
  502: "The server is not reachable right now.",
};

/** Builds an ApiError from a non-OK response with the API's `{ error: { code, message } }` body. */
export async function toApiError(res: Response): Promise<ApiError> {
  let code = "HTTP_ERROR";
  let message = FALLBACK_MESSAGES[res.status] ?? "Something went wrong. Please try again.";
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    if (body.error?.code) code = body.error.code;
    if (body.error?.message) message = body.error.message;
  } catch {
    // Not JSON (e.g. a proxy error page): keep the fallback.
  }
  const retryAfter = Number(res.headers.get("retry-after"));
  return new ApiError(res.status, code, message, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined);
}

export interface ApiOptions extends Omit<RequestInit, "body"> {
  json?: unknown;
  body?: BodyInit;
}

/** Fetches `/api{path}` and returns the parsed JSON (undefined for 204). Throws ApiError. */
export async function api<T = unknown>(path: string, options: ApiOptions = {}): Promise<T> {
  const { json, headers, ...init } = options;
  const res = await fetch(`/api${path}`, {
    credentials: "same-origin",
    ...init,
    headers: json === undefined ? headers : { "content-type": "application/json", ...headers },
    body: json === undefined ? init.body : JSON.stringify(json),
  });
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204 || res.status === 202) return undefined as T;
  return (await res.json()) as T;
}

/** True for an error that means "log in again". */
export function isUnauthenticated(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}
