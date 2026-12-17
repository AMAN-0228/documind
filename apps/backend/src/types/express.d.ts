export interface AuthContext {
  userId: string;
  workspaceId: string;
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth. */
      auth?: AuthContext;
    }
  }
}
