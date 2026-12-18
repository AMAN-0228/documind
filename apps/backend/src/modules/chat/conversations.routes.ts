import { Router, type RequestHandler } from "express";
import { getAuth } from "../../http/middleware/require-auth.ts";
import { rateLimit, refundRateLimit, type RateLimiter } from "../../http/middleware/rate-limit.ts";
import { describeError, notFound } from "../../lib/errors.ts";
import { askSchema, conversationIdSchema, createConversationSchema } from "./conversations.schemas.ts";
import type { AnswerSink, ConversationsService } from "./conversations.service.ts";
import { isOpen, sendEvent, startHeartbeat, startSse } from "./sse.ts";

export interface ConversationsRouterDeps {
  conversations: ConversationsService;
  rateLimiter: RateLimiter;
  /** Questions per user per minute (D-42: protects the shared Gemini quota). */
  questionsPerMinute?: number;
}

function parseId(raw: unknown): string {
  const id = conversationIdSchema.safeParse(raw);
  if (!id.success) throw notFound("Conversation");
  return id.data;
}

/** Mounted behind requireAuth. Every call is scoped to req.auth's workspace and user. */
export function conversationsRouter(deps: ConversationsRouterDeps): Router {
  const router = Router();
  const owner = (req: Parameters<typeof getAuth>[0]) => {
    const { workspaceId, userId } = getAuth(req);
    return { workspaceId, userId };
  };

  router.post("/conversations", async (req, res) => {
    const { title } = createConversationSchema.parse(req.body ?? {});
    const conversation = await deps.conversations.create(owner(req), title);
    res.status(201).json({ conversation });
  });

  router.get("/conversations", async (req, res) => {
    res.json({ conversations: await deps.conversations.list(owner(req)) });
  });

  router.get("/conversations/:id", async (req, res) => {
    res.json(await deps.conversations.get(owner(req), parseId(req.params.id)));
  });

  router.delete("/conversations/:id", async (req, res) => {
    await deps.conversations.delete(owner(req), parseId(req.params.id));
    res.status(204).end();
  });

  // Validation runs before the rate limit, so malformed requests don't use up the user's questions.
  const validateAsk: RequestHandler = (req, res, next) => {
    const conversationId = parseId(req.params.id);
    const { content } = askSchema.parse(req.body ?? {});
    res.locals.ask = { conversationId, content };
    next();
  };
  // Chat fails open when Redis is down: answering doesn't need Redis, and the limit only protects
  // the shared Gemini quota (D-42). Auth keeps failing closed.
  const askLimit = rateLimit(
    deps.rateLimiter,
    [{ name: "chat-user", limit: deps.questionsPerMinute ?? 10, windowSec: 60, key: (req) => req.auth?.userId ?? null }],
    { onLimiterError: "open" },
  );

  /**
   * Streams the answer as server-sent events. Errors before the stream starts (404, validation,
   * rate limit) are normal JSON responses; after that, failures arrive as an `error` event.
   */
  router.post("/conversations/:id/messages", validateAsk, askLimit, async (req, res) => {
    const { conversationId, content } = res.locals.ask as { conversationId: string; content: string };

    // `res` "close" fires when the client goes away (req "close" can fire once the body is read).
    const disconnected = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) disconnected.abort();
    });

    let stopHeartbeat: (() => void) | undefined;
    const open = () => {
      if (stopHeartbeat) return;
      startSse(res);
      stopHeartbeat = startHeartbeat(res);
    };
    const event = (name: string, data: unknown) => {
      open();
      sendEvent(res, name, data);
    };
    const sink: AnswerSink = {
      message: (ids) => event("message", ids),
      token: (text) => event("token", { text }),
      citations: (citations) => event("citations", citations),
      done: () => event("done", {}),
      error: (code, message) => event("error", { code, message }),
    };

    try {
      await deps.conversations.ask(owner(req), conversationId, content, sink, disconnected.signal, req.log);
    } catch (error) {
      if (!stopHeartbeat) {
        // Nothing sent yet (e.g. 404): the question wasn't asked, so it doesn't count against the
        // limit, and the error handler answers with JSON.
        await refundRateLimit(req, res);
        throw error;
      }
      req.log.error({ err: describeError(error) }, "Chat stream failed");
      sendEvent(res, "error", { code: "INTERNAL_ERROR", message: "Something went wrong. Try again." });
    } finally {
      stopHeartbeat?.();
      if (stopHeartbeat && isOpen(res)) res.end();
    }
  });

  return router;
}
