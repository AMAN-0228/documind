import { z } from "zod";

export const conversationIdSchema = z.uuid();

export const createConversationSchema = z
  .object({ title: z.string().trim().min(1).max(200).optional() })
  .strict();

/** 1–2,000 characters after trimming (flows/rag-chat.md). */
export const askSchema = z
  .object({ content: z.string().trim().min(1, "Ask a question").max(2_000, "Questions can be at most 2,000 characters") })
  .strict();
