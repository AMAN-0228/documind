/**
 * An error that is safe to show to API clients.
 * Anything else that reaches the error handler is reported as a generic 500.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what = "Resource") => new AppError(404, "NOT_FOUND", `${what} not found`);
export const badRequest = (message: string, details?: unknown) => new AppError(400, "BAD_REQUEST", message, details);
export const unauthorized = () => new AppError(401, "UNAUTHORIZED", "Authentication required");
export const forbidden = () => new AppError(403, "FORBIDDEN", "You do not have access to this resource");
