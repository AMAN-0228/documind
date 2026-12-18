import { randomUUID } from "node:crypto";
import type { CitationSnapshot } from "../modules/chat/citations.ts";
import {
  completedExchanges,
  type ConversationsRepository,
  type ConversationView,
  type MessageView,
  type Owner,
} from "../modules/chat/conversations.repository.ts";
import type { AnswerSink, ChatErrorCode } from "../modules/chat/conversations.service.ts";
import { LlmError, type LlmProvider, type LlmRequest } from "../modules/chat/llm-provider.ts";
import type { RetrievalRepository, RetrievedChunk, SearchInput } from "../modules/retrieval/retrieval.repository.ts";

interface FakeConversation extends ConversationView, Owner {}
interface FakeMessage extends MessageView {
  conversationId: string;
}

/** In-memory ConversationsRepository with the Prisma one's scoping and ordering. */
export class InMemoryConversationsRepository implements ConversationsRepository {
  conversations: FakeConversation[] = [];
  messages: FakeMessage[] = [];
  /** Set to make the next addAssistantMessage fail, as a database error would. */
  failNextAssistantSave: Error | null = null;
  private tick = 0;

  /** Strictly increasing, so ordering by time is deterministic. */
  private now() {
    return new Date(Date.UTC(2026, 11, 18) + this.tick++ * 1000);
  }

  private owned(owner: Owner, id: string) {
    return this.conversations.find((c) => c.id === id && c.workspaceId === owner.workspaceId && c.userId === owner.userId);
  }

  private view({ workspaceId: _w, userId: _u, ...view }: FakeConversation): ConversationView {
    return { ...view };
  }

  private touch(conversationId: string) {
    const conversation = this.conversations.find((c) => c.id === conversationId);
    if (conversation) conversation.updatedAt = this.now();
  }

  async create(owner: Owner, title: string) {
    const at = this.now();
    const conversation: FakeConversation = { id: randomUUID(), title, createdAt: at, updatedAt: at, ...owner };
    this.conversations.push(conversation);
    return this.view(conversation);
  }

  async list(owner: Owner) {
    return this.conversations
      .filter((c) => c.workspaceId === owner.workspaceId && c.userId === owner.userId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .map((c) => this.view(c));
  }

  async get(owner: Owner, conversationId: string) {
    const conversation = this.owned(owner, conversationId);
    return conversation ? this.view(conversation) : null;
  }

  async listMessages(conversationId: string) {
    return this.messages
      .filter((m) => m.conversationId === conversationId)
      .map(({ conversationId: _c, ...m }) => ({ ...m }));
  }

  async recentHistory(conversationId: string, limit: number) {
    return completedExchanges(
      this.messages.filter((m) => m.conversationId === conversationId),
      limit,
    );
  }

  async addUserMessage(input: { conversationId: string; content: string; titleIfEmpty: string }) {
    const message: FakeMessage = {
      id: randomUUID(),
      conversationId: input.conversationId,
      role: "USER",
      content: input.content,
      status: "COMPLETED",
      citations: [],
      createdAt: this.now(),
    };
    this.messages.push(message);
    this.touch(input.conversationId);
    const conversation = this.conversations.find((c) => c.id === input.conversationId);
    if (conversation && conversation.title === "") conversation.title = input.titleIfEmpty;
    const { conversationId: _c, ...view } = message;
    return view;
  }

  async addAssistantMessage(input: {
    id: string;
    conversationId: string;
    content: string;
    status: "COMPLETED" | "FAILED";
    citations: CitationSnapshot[];
  }) {
    if (this.failNextAssistantSave) {
      const error = this.failNextAssistantSave;
      this.failNextAssistantSave = null;
      throw error;
    }
    if (!this.conversations.some((c) => c.id === input.conversationId)) {
      throw new Error("Foreign key constraint violated: messages_conversation_id_fkey");
    }
    const message: FakeMessage = { ...input, role: "ASSISTANT", createdAt: this.now() };
    this.messages.push(message);
    this.touch(input.conversationId);
    const { conversationId: _c, ...view } = message;
    return view;
  }

  async delete(owner: Owner, conversationId: string) {
    if (!this.owned(owner, conversationId)) return false;
    this.conversations = this.conversations.filter((c) => c.id !== conversationId);
    this.messages = this.messages.filter((m) => m.conversationId !== conversationId);
    return true;
  }
}

/** Returns the chunks registered for a workspace and model, like the SQL filter does. */
export class FakeRetrievalRepository implements RetrievalRepository {
  chunks: (RetrievedChunk & { workspaceId: string; embeddingModel: string })[] = [];
  searches: SearchInput[] = [];

  async search(input: SearchInput) {
    this.searches.push(input);
    return this.chunks
      .filter((c) => c.workspaceId === input.workspaceId && c.embeddingModel === input.embeddingModel)
      .slice(0, input.k)
      .map(({ workspaceId: _w, embeddingModel: _m, ...chunk }) => chunk);
  }
}

export function chunk(overrides: Partial<RetrievedChunk> = {}): RetrievedChunk {
  return {
    chunkId: randomUUID(),
    documentId: randomUUID(),
    documentTitle: "Annual report 2025",
    chunkIndex: 0,
    pageStart: 1,
    pageEnd: 1,
    content: "Revenue grew 12% in 2025.",
    similarity: 0.9,
    ...overrides,
  };
}

/**
 * Scripted model. `tokens` are streamed in order; `failAfter` throws an LlmError after that many
 * tokens; `waitForAbort` streams the tokens and then hangs until the request is aborted.
 */
export class FakeLlm implements LlmProvider {
  readonly model = "fake-llm";
  tokens: string[] = ["Revenue grew 12% ", "[S1]."];
  failAfter: { count: number; error: LlmError } | null = null;
  waitForAbort = false;
  requests: LlmRequest[] = [];

  async *stream(request: LlmRequest) {
    this.requests.push(request);
    for (const [i, token] of this.tokens.entries()) {
      if (this.failAfter && i === this.failAfter.count) throw this.failAfter.error;
      yield token;
    }
    if (this.failAfter && this.failAfter.count >= this.tokens.length) throw this.failAfter.error;
    if (this.waitForAbort) {
      await new Promise<void>((resolve) => {
        if (request.signal.aborted) resolve();
        request.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      throw new LlmError("aborted", "LLM_ERROR");
    }
  }
}

/** Records every sink call in order. */
export class RecordingSink implements AnswerSink {
  events: { name: string; data: unknown }[] = [];
  onToken?: () => void;
  message(ids: { userMessageId: string; assistantMessageId: string }) {
    this.events.push({ name: "message", data: ids });
  }
  token(text: string) {
    this.events.push({ name: "token", data: { text } });
    this.onToken?.();
  }
  citations(citations: CitationSnapshot[]) {
    this.events.push({ name: "citations", data: citations });
  }
  done() {
    this.events.push({ name: "done", data: {} });
  }
  error(code: ChatErrorCode, message: string) {
    this.events.push({ name: "error", data: { code, message } });
  }
  names() {
    return this.events.map((e) => e.name);
  }
  text() {
    return this.events
      .filter((e) => e.name === "token")
      .map((e) => (e.data as { text: string }).text)
      .join("");
  }
}
