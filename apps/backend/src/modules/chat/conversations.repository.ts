import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/prisma.ts";
import type { CitationSnapshot } from "./citations.ts";
import type { HistoryMessage } from "./prompt.ts";

export interface ConversationView {
  id: string;
  /** Empty until the first question gives it one (unless one was set at creation). */
  title: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MessageView {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  status: "COMPLETED" | "FAILED";
  citations: CitationSnapshot[];
  createdAt: Date;
}

/** Who is asking. Every query is scoped by both (flows/rag-chat.md). */
export interface Owner {
  workspaceId: string;
  userId: string;
}

export interface ConversationsRepository {
  create(owner: Owner, title: string): Promise<ConversationView>;
  /** Newest activity first. */
  list(owner: Owner): Promise<ConversationView[]>;
  /** Null if missing or owned by someone else. */
  get(owner: Owner, conversationId: string): Promise<ConversationView | null>;
  /** Oldest first, by (created_at, id). Call only after `get` confirmed ownership. */
  listMessages(conversationId: string): Promise<MessageView[]>;
  /** The last `limit` COMPLETED messages, oldest first: the history sent to the model. */
  recentHistory(conversationId: string, limit: number): Promise<HistoryMessage[]>;
  /** Saves a question and marks the conversation active; sets the title if it is still empty. */
  addUserMessage(input: { conversationId: string; content: string; titleIfEmpty: string }): Promise<MessageView>;
  /** Saves an answer (completed or failed) under a pre-generated id and marks the conversation active. */
  addAssistantMessage(input: {
    id: string;
    conversationId: string;
    content: string;
    status: "COMPLETED" | "FAILED";
    citations: CitationSnapshot[];
  }): Promise<MessageView>;
  /** False if missing or owned by someone else. Messages cascade. */
  delete(owner: Owner, conversationId: string): Promise<boolean>;
}

const conversationFields = { id: true, title: true, createdAt: true, updatedAt: true } as const;
const messageFields = { id: true, role: true, content: true, status: true, citations: true, createdAt: true } as const;

type MessageRow = Prisma.MessageGetPayload<{ select: typeof messageFields }>;

function toMessage(row: MessageRow): MessageView {
  return { ...row, citations: row.citations as unknown as CitationSnapshot[] };
}

export function createPrismaConversationsRepository(db: Db): ConversationsRepository {
  return {
    create(owner, title) {
      return db.conversation.create({
        data: { workspaceId: owner.workspaceId, userId: owner.userId, title },
        select: conversationFields,
      });
    },

    list(owner) {
      return db.conversation.findMany({
        where: { workspaceId: owner.workspaceId, userId: owner.userId },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        select: conversationFields,
      });
    },

    get(owner, conversationId) {
      return db.conversation.findFirst({
        where: { id: conversationId, workspaceId: owner.workspaceId, userId: owner.userId },
        select: conversationFields,
      });
    },

    async listMessages(conversationId) {
      const rows = await db.message.findMany({
        where: { conversationId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: messageFields,
      });
      return rows.map(toMessage);
    },

    async recentHistory(conversationId, limit) {
      const rows = await db.message.findMany({
        where: { conversationId, status: "COMPLETED" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
        select: { role: true, content: true },
      });
      return rows.reverse();
    },

    async addUserMessage({ conversationId, content, titleIfEmpty }) {
      const [message] = await db.$transaction([
        db.message.create({ data: { conversationId, role: "USER", content }, select: messageFields }),
        db.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } }),
        db.conversation.updateMany({ where: { id: conversationId, title: "" }, data: { title: titleIfEmpty } }),
      ]);
      return toMessage(message);
    },

    async addAssistantMessage({ id, conversationId, content, status, citations }) {
      const [message] = await db.$transaction([
        db.message.create({
          data: {
            id,
            conversationId,
            role: "ASSISTANT",
            content,
            status,
            citations: citations as unknown as Prisma.InputJsonValue,
          },
          select: messageFields,
        }),
        db.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } }),
      ]);
      return toMessage(message);
    },

    async delete(owner, conversationId) {
      const result = await db.conversation.deleteMany({
        where: { id: conversationId, workspaceId: owner.workspaceId, userId: owner.userId },
      });
      return result.count > 0;
    },
  };
}
