import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import { describeError, notFound } from "../../lib/errors.ts";
import { EmbeddingError } from "../embeddings/embedding-provider.ts";
import type { RetrievalService } from "../retrieval/retrieval.service.ts";
import { buildCitations, type CitationSnapshot } from "./citations.ts";
import type { ConversationsRepository, ConversationView, MessageView, Owner } from "./conversations.repository.ts";
import { LlmError, type LlmProvider } from "./llm-provider.ts";
import { buildPrompt, labelSources } from "./prompt.ts";

/** Messages in the history sent to the model (flows/rag-chat.md). */
export const HISTORY_MESSAGES = 6;
export const TITLE_MAX_CHARS = 80;
export const NO_SOURCES_ANSWER = "I couldn't find anything about that in your documents.";

/** Error codes sent in the SSE `error` event, with the text shown to the user. */
export const CHAT_ERRORS = {
  LLM_BUSY: "The AI service is busy, try again shortly.",
  LLM_ERROR: "The AI service couldn't answer. Try again.",
  EMBEDDING_UNAVAILABLE: "Search is unavailable right now. Try again shortly.",
  INTERNAL_ERROR: "Something went wrong. Try again.",
} as const;
export type ChatErrorCode = keyof typeof CHAT_ERRORS;

/** Receives the answer as it is produced; the route writes each call as an SSE event. */
export interface AnswerSink {
  message(ids: { userMessageId: string; assistantMessageId: string }): void;
  token(text: string): void;
  citations(citations: CitationSnapshot[]): void;
  done(): void;
  error(code: ChatErrorCode, message: string): void;
}

export interface ConversationsServiceDeps {
  repo: ConversationsRepository;
  retrieval: RetrievalService;
  llm: LlmProvider;
}

export class ConversationsService {
  constructor(private readonly deps: ConversationsServiceDeps) {}

  create(owner: Owner, title?: string): Promise<ConversationView> {
    // The schema limits titles to TITLE_MAX_CHARS, so titleFrom only flattens whitespace here.
    return this.deps.repo.create(owner, title ? titleFrom(title) : "");
  }

  list(owner: Owner): Promise<ConversationView[]> {
    return this.deps.repo.list(owner);
  }

  async get(owner: Owner, conversationId: string): Promise<{ conversation: ConversationView; messages: MessageView[] }> {
    const conversation = await this.deps.repo.get(owner, conversationId);
    if (!conversation) throw notFound("Conversation");
    return { conversation, messages: await this.deps.repo.listMessages(conversationId) };
  }

  async delete(owner: Owner, conversationId: string): Promise<void> {
    if (!(await this.deps.repo.delete(owner, conversationId))) throw notFound("Conversation");
  }

  /**
   * Answers a question (flows/rag-chat.md, "Answering a question").
   * Throws (404) only before the first sink call; after that every failure is reported through
   * `sink.error` and saved as a FAILED answer, so the stream always ends cleanly.
   * `signal` is aborted when the client disconnects: generation stops and the partial answer is saved as FAILED.
   */
  async ask(owner: Owner, conversationId: string, question: string, sink: AnswerSink, signal: AbortSignal, log: Logger): Promise<void> {
    const { repo, retrieval, llm } = this.deps;
    const conversation = await repo.get(owner, conversationId);
    if (!conversation) throw notFound("Conversation");

    // History first, so it doesn't include the question being asked.
    const history = await repo.recentHistory(conversationId, HISTORY_MESSAGES);
    const userMessage = await repo.addUserMessage({ conversationId, content: question, titleIfEmpty: titleFrom(question) });
    const assistantMessageId = randomUUID();
    sink.message({ userMessageId: userMessage.id, assistantMessageId });
    const logContext = { conversationId, assistantMessageId };

    let answer = "";
    // A save that fails because the user deleted the conversation meanwhile (e.g. from another tab)
    // isn't an error: there is nothing left to save the answer to, so the stream just ends.
    const deletedMeanwhile = async () => (await repo.get(owner, conversationId).catch(() => conversation)) === null;
    const stopDeleted = () => log.info(logContext, "Conversation was deleted during the answer");

    const fail = async (code: ChatErrorCode, error?: unknown) => {
      if (error !== undefined && !signal.aborted) {
        log.warn({ ...logContext, code, err: describeError(error) }, "Answer failed");
      }
      try {
        await repo.addAssistantMessage({ id: assistantMessageId, conversationId, content: answer, status: "FAILED", citations: [] });
      } catch (saveError) {
        if (await deletedMeanwhile()) return stopDeleted();
        log.error({ ...logContext, err: describeError(saveError) }, "Could not save the failed answer");
      }
      if (!signal.aborted) sink.error(code, CHAT_ERRORS[code]);
    };
    const saveFailed = async (error: unknown) => ((await deletedMeanwhile()) ? stopDeleted() : fail("INTERNAL_ERROR", error));

    let chunks;
    try {
      chunks = await retrieval.retrieve(owner.workspaceId, question);
    } catch (error) {
      return fail(error instanceof EmbeddingError ? "EMBEDDING_UNAVAILABLE" : "INTERNAL_ERROR", error);
    }

    // Nothing to answer from (no processed documents yet): don't call the model.
    if (chunks.length === 0) {
      answer = NO_SOURCES_ANSWER;
      try {
        await repo.addAssistantMessage({ id: assistantMessageId, conversationId, content: answer, status: "COMPLETED", citations: [] });
      } catch (error) {
        return saveFailed(error);
      }
      sink.token(answer);
      sink.citations([]);
      sink.done();
      return;
    }

    const sources = labelSources(chunks);
    const prompt = buildPrompt({ question, history, sources });
    // Only a disconnect that cuts the stream short fails the answer. If the stream had already
    // finished, the answer is complete and is saved as COMPLETED even though no one is listening.
    let interrupted = false;
    try {
      for await (const text of llm.stream({ ...prompt, signal })) {
        if (signal.aborted) {
          interrupted = true;
          break;
        }
        answer += text;
        sink.token(text);
      }
    } catch (error) {
      return fail(error instanceof LlmError ? error.code : "LLM_ERROR", error);
    }
    if (interrupted) return fail("LLM_ERROR");
    if (answer.trim() === "") return fail("LLM_ERROR", new Error("The model returned an empty answer"));

    const citations = buildCitations(answer, sources);
    try {
      await repo.addAssistantMessage({ id: assistantMessageId, conversationId, content: answer, status: "COMPLETED", citations });
    } catch (error) {
      return saveFailed(error);
    }
    log.info({ ...logContext, sources: sources.length, citations: citations.length, model: llm.model }, "Answered");
    sink.citations(citations);
    sink.done();
  }
}

/** One line, at most TITLE_MAX_CHARS characters (whole code points). */
export function titleFrom(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const chars = [...flat];
  return chars.length <= TITLE_MAX_CHARS ? flat : `${chars.slice(0, TITLE_MAX_CHARS - 1).join("").trimEnd()}…`;
}
