import { beforeEach, describe, expect, it } from "vitest";
import { chunk, FakeLlm, FakeRetrievalRepository, InMemoryConversationsRepository, RecordingSink } from "../../testing/chat-fakes.ts";
import { FakeEmbeddingProvider, silentLogger } from "../../testing/processing-fakes.ts";
import type { Logger } from "pino";
import { EmbeddingError } from "../embeddings/embedding-provider.ts";
import { RetrievalService } from "../retrieval/retrieval.service.ts";
import type { CitationSnapshot } from "./citations.ts";
import { completedExchanges } from "./conversations.repository.ts";
import { CHAT_ERRORS, ConversationsService, NO_SOURCES_ANSWER, titleFrom } from "./conversations.service.ts";
import { LlmError } from "./llm-provider.ts";

const owner = { workspaceId: "ws-1", userId: "user-1" };
const stranger = { workspaceId: "ws-2", userId: "user-2" };

let repo: InMemoryConversationsRepository;
let retrievalRepo: FakeRetrievalRepository;
let embeddings: FakeEmbeddingProvider;
let llm: FakeLlm;
let service: ConversationsService;

beforeEach(() => {
  repo = new InMemoryConversationsRepository();
  retrievalRepo = new FakeRetrievalRepository();
  embeddings = new FakeEmbeddingProvider();
  llm = new FakeLlm();
  service = new ConversationsService({ repo, retrieval: new RetrievalService({ repo: retrievalRepo, embeddings }), llm });
});

function addChunks(n = 2, workspaceId = owner.workspaceId) {
  for (let i = 0; i < n; i++) {
    retrievalRepo.chunks.push({ ...chunk({ content: `Fact ${i}.`, chunkIndex: i }), workspaceId, embeddingModel: embeddings.model });
  }
}

async function ask(question = "How did revenue change?", signal = new AbortController().signal) {
  const conversation = await service.create(owner);
  const sink = new RecordingSink();
  await service.ask(owner, conversation.id, question, sink, signal, silentLogger);
  const messages = await repo.listMessages(conversation.id);
  return { conversation, sink, messages };
}

describe("ask: success", () => {
  it("streams tokens, then citations, then done, and saves both messages", async () => {
    addChunks();
    const { sink, messages } = await ask();
    expect(sink.names()).toEqual(["message", "token", "token", "citations", "done"]);
    expect(sink.text()).toBe("Revenue grew 12% [S1].");
    const ids = sink.events[0]!.data as { userMessageId: string; assistantMessageId: string };
    expect(messages.map((m) => [m.id, m.role, m.status])).toEqual([
      [ids.userMessageId, "USER", "COMPLETED"],
      [ids.assistantMessageId, "ASSISTANT", "COMPLETED"],
    ]);
    expect(messages[1]!.content).toBe("Revenue grew 12% [S1].");
    expect(messages[1]!.citations.map((c) => c.excerpt)).toEqual(["Fact 0."]);
    expect(sink.events[3]!.data).toEqual(messages[1]!.citations);
  });

  it("drops labels the model invented", async () => {
    addChunks(2);
    llm.tokens = ["A [S2]. B [S9]. C [S1, S5]."];
    const { messages } = await ask();
    expect(messages[1]!.citations.map((c: CitationSnapshot) => c.label)).toEqual(["S2", "S1"]);
  });

  it("searches only the asker's workspace, with the configured embedding model", async () => {
    addChunks(1, stranger.workspaceId);
    await ask();
    expect(retrievalRepo.searches).toEqual([expect.objectContaining({ workspaceId: owner.workspaceId, embeddingModel: embeddings.model, k: 6 })]);
  });

  it("titles the conversation from the first question only", async () => {
    addChunks();
    const { conversation } = await ask("  What   was revenue\nin 2025?  ");
    await service.ask(owner, conversation.id, "Second question", new RecordingSink(), new AbortController().signal, silentLogger);
    expect((await repo.get(owner, conversation.id))!.title).toBe("What was revenue in 2025?");
  });

  it("sends earlier completed exchanges as history, leaving out a failed question and its answer", async () => {
    addChunks();
    const { conversation } = await ask("first question");
    llm.failAfter = { count: 0, error: new LlmError("x", "LLM_ERROR") };
    await service.ask(owner, conversation.id, "second question", new RecordingSink(), new AbortController().signal, silentLogger);
    llm.failAfter = null;
    await service.ask(owner, conversation.id, "third question", new RecordingSink(), new AbortController().signal, silentLogger);
    const messages = llm.requests[2]!.messages;
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(messages[0]!.content).toBe("first question");
    expect(messages[2]!.content).toMatch(/^Sources:/);
    expect(messages[2]!.content).toMatch(/Question: third question$/);
    expect(JSON.stringify(messages)).not.toContain("second question");
  });
});

describe("ask: empty workspace", () => {
  it("answers without calling the model", async () => {
    const { sink, messages } = await ask();
    expect(llm.requests).toHaveLength(0);
    expect(sink.names()).toEqual(["message", "token", "citations", "done"]);
    expect(sink.text()).toBe(NO_SOURCES_ANSWER);
    expect(messages[1]).toMatchObject({ status: "COMPLETED", content: NO_SOURCES_ANSWER, citations: [] });
  });
});

describe("ask: failures", () => {
  it.each([
    ["LLM_BUSY" as const, new LlmError("429", "LLM_BUSY")],
    ["LLM_ERROR" as const, new LlmError("500", "LLM_ERROR")],
    ["LLM_ERROR" as const, new Error("unexpected")],
  ])("saves the partial answer as FAILED and sends %s", async (code, error) => {
    addChunks();
    llm.failAfter = { count: 1, error: error as LlmError };
    const { sink, messages } = await ask();
    expect(sink.names()).toEqual(["message", "token", "error"]);
    expect(sink.events.at(-1)!.data).toEqual({ code, message: CHAT_ERRORS[code] });
    expect(messages[1]).toMatchObject({ role: "ASSISTANT", status: "FAILED", content: "Revenue grew 12% ", citations: [] });
  });

  it("sends EMBEDDING_UNAVAILABLE when the question can't be embedded, and keeps the question", async () => {
    addChunks();
    embeddings.embedQuery = async () => {
      throw new EmbeddingError("ollama down", true);
    };
    const { sink, messages } = await ask();
    expect(sink.events.at(-1)).toEqual({ name: "error", data: { code: "EMBEDDING_UNAVAILABLE", message: CHAT_ERRORS.EMBEDDING_UNAVAILABLE } });
    expect(messages.map((m) => [m.role, m.status])).toEqual([
      ["USER", "COMPLETED"],
      ["ASSISTANT", "FAILED"],
    ]);
    expect(llm.requests).toHaveLength(0);
  });

  it("treats an empty answer as a failure", async () => {
    addChunks();
    llm.tokens = [];
    const { sink, messages } = await ask();
    expect(sink.names()).toEqual(["message", "error"]);
    expect(messages[1]!.status).toBe("FAILED");
  });

  it("reports an error if the answer can't be saved", async () => {
    addChunks();
    repo.failNextAssistantSave = new Error("db down");
    const { sink, messages } = await ask();
    expect(sink.names()).toEqual(["message", "token", "token", "error"]);
    expect(messages[1]!.status).toBe("FAILED");
  });

  it("saves a finished answer as COMPLETED even if the client left right after the last token", async () => {
    addChunks();
    const controller = new AbortController();
    const conversation = await service.create(owner);
    const sink = new RecordingSink();
    sink.onToken = () => {
      if (sink.names().filter((n) => n === "token").length === 2) controller.abort();
    };
    await service.ask(owner, conversation.id, "q", sink, controller.signal, silentLogger);
    const messages = await repo.listMessages(conversation.id);
    expect(messages[1]).toMatchObject({ status: "COMPLETED", content: "Revenue grew 12% [S1]." });
    expect(messages[1]!.citations.map((c) => c.label)).toEqual(["S1"]);
  });

  it("ends quietly when the conversation is deleted during the answer", async () => {
    addChunks();
    const conversation = await service.create(owner);
    const sink = new RecordingSink();
    sink.onToken = () => void repo.delete(owner, conversation.id);
    const logged: { level: string; msg: string }[] = [];
    const log = {
      info: (_: unknown, msg: string) => logged.push({ level: "info", msg }),
      warn: (_: unknown, msg: string) => logged.push({ level: "warn", msg }),
      error: (_: unknown, msg: string) => logged.push({ level: "error", msg }),
    } as unknown as Logger;
    await service.ask(owner, conversation.id, "q", sink, new AbortController().signal, log);
    expect(sink.names()).toEqual(["message", "token", "token"]);
    expect(logged).toEqual([{ level: "info", msg: "Conversation was deleted during the answer" }]);
    expect(repo.messages).toEqual([]);
  });

  it("stops on disconnect, saves the partial answer as FAILED and sends nothing more", async () => {
    addChunks();
    llm.waitForAbort = true;
    const controller = new AbortController();
    const conversation = await service.create(owner);
    const sink = new RecordingSink();
    sink.onToken = () => {
      if (sink.names().filter((n) => n === "token").length === 2) controller.abort();
    };
    await service.ask(owner, conversation.id, "q", sink, controller.signal, silentLogger);
    expect(sink.names()).toEqual(["message", "token", "token"]);
    const messages = await repo.listMessages(conversation.id);
    expect(messages[1]).toMatchObject({ status: "FAILED", content: "Revenue grew 12% [S1]." });
  });
});

describe("ownership", () => {
  it("returns 404 for another user's conversation before saving or sending anything", async () => {
    const conversation = await service.create(owner);
    const sink = new RecordingSink();
    await expect(service.ask(stranger, conversation.id, "q", sink, new AbortController().signal, silentLogger)).rejects.toMatchObject({ status: 404 });
    await expect(service.get(stranger, conversation.id)).rejects.toMatchObject({ status: 404 });
    await expect(service.delete(stranger, conversation.id)).rejects.toMatchObject({ status: 404 });
    expect(sink.events).toEqual([]);
    expect(repo.messages).toEqual([]);
  });
});

describe("completedExchanges", () => {
  const m = (role: "USER" | "ASSISTANT", content: string, status: "COMPLETED" | "FAILED" = "COMPLETED") => ({ role, content, status });

  it("keeps only questions answered successfully, with their answers", () => {
    expect(
      completedExchanges(
        [m("USER", "q1"), m("ASSISTANT", "a1"), m("USER", "q2"), m("ASSISTANT", "", "FAILED"), m("USER", "q3"), m("ASSISTANT", "a3"), m("USER", "q4 still streaming")],
        6,
      ),
    ).toEqual([
      { role: "USER", content: "q1" },
      { role: "ASSISTANT", content: "a1" },
      { role: "USER", content: "q3" },
      { role: "ASSISTANT", content: "a3" },
    ]);
  });

  it("keeps the most recent messages up to the limit", () => {
    const messages = [m("USER", "q1"), m("ASSISTANT", "a1"), m("USER", "q2"), m("ASSISTANT", "a2")];
    expect(completedExchanges(messages, 2).map((x) => x.content)).toEqual(["q2", "a2"]);
    expect(completedExchanges(messages, 0)).toEqual([]);
  });
});

describe("titleFrom", () => {
  it("flattens whitespace and cuts at 80 characters", () => {
    expect(titleFrom(" a\n b ")).toBe("a b");
    const title = titleFrom("x".repeat(200));
    expect([...title]).toHaveLength(80);
    expect(title.endsWith("…")).toBe(true);
  });
});
