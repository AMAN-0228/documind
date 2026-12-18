import { z } from "zod";

export const conversationIdSchema = z.uuid();

/** Same 80-character limit as titles taken from the first question (TITLE_MAX_CHARS), so a title is never cut. */
export const createConversationSchema = z
  .object({ title: z.string().trim().min(1).max(80, "Titles can be at most 80 characters").optional() })
  .strict();

/** 1–2,000 characters after trimming (flows/rag-chat.md). */
export const askSchema = z
  .object({ content: z.string().trim().min(1, "Ask a question").max(2_000, "Questions can be at most 2,000 characters") })
  .strict();
