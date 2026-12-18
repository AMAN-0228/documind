import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./http/app.ts";
import { createRedisRateLimiter } from "./http/middleware/rate-limit.ts";
import { createPrismaAuthRepository } from "./modules/auth/auth.repository.ts";
import { AuthService } from "./modules/auth/auth.service.ts";
import { SessionService } from "./modules/auth/session.service.ts";
import { createPrismaConversationsRepository } from "./modules/chat/conversations.repository.ts";
import { ConversationsService } from "./modules/chat/conversations.service.ts";
import { createPrismaDocumentsRepository } from "./modules/documents/documents.repository.ts";
import { DocumentsService } from "./modules/documents/documents.service.ts";
import { extractText } from "./modules/processing/extract/index.ts";
import { createProcessDocumentHandler } from "./modules/processing/pipeline.ts";
import { createPrismaProcessingRepository } from "./modules/processing/processing.repository.ts";
import { createPrismaSweeperRepository } from "./modules/processing/sweeper.repository.ts";
import { createSweeper } from "./modules/processing/sweeper.ts";
import { createPrismaRetrievalRepository } from "./modules/retrieval/retrieval.repository.ts";
import { RetrievalService } from "./modules/retrieval/retrieval.service.ts";
import { LocalStorage } from "./modules/storage/local-storage.ts";
import { createBullProcessingQueue } from "./queue/enqueue.ts";
import { createDocumentProcessingQueue, type DocumentProcessingJobData } from "./queue/queues.ts";
import { FakeLlm } from "./testing/chat-fakes.ts";
import { buildPdf } from "./testing/document-fixtures.ts";
import { TEST_ORIGIN, TEST_RATE_LIMIT_SECRET } from "./testing/fakes.ts";
import { createTestDb, createTestRedis, resetDatabase } from "./testing/integration.ts";
import { FakeEmbeddingProvider, silentLogger } from "./testing/processing-fakes.ts";

/**
 * The MVP acceptance flow (product/scope.md) through the real app wiring, Postgres, Redis, BullMQ
 * and disk: register → upload → the worker's handler processes the queued job → ask → streamed
 * answer with citations → reopen the conversation → delete the document → purge. Only the AI
 * providers are fakes (testing.md: never real Ollama or Gemini in tests).
 */
const db = createTestDb();
const redis = createTestRedis();
const queue = createDocumentProcessingQueue(redis);
const embeddings = new FakeEmbeddingProvider();
const llm = new FakeLlm();
let storageDir: string;
let storage: LocalStorage;

function buildApp() {
  const authRepository = createPrismaAuthRepository(db);
  const sessions = new SessionService(authRepository, { ttlDays: 7 });
  const rateLimiter = createRedisRateLimiter(redis);
  return createApp({
    config: { appOrigin: TEST_ORIGIN, cookies: { secure: false }, rateLimitSecret: TEST_RATE_LIMIT_SECRET, trustProxy: ["loopback"] },
    auth: { service: new AuthService(authRepository, sessions), sessions, rateLimiter },
    documents: {
      service: new DocumentsService({
        repo: createPrismaDocumentsRepository(db),
        storage,
        queue: createBullProcessingQueue(queue),
        maxDocuments: 50,
      }),
      maxUploadBytes: 20 * 1024 * 1024,
    },
    conversations: {
      service: new ConversationsService({
        repo: createPrismaConversationsRepository(db),
        retrieval: new RetrievalService({ repo: createPrismaRetrievalRepository(db), embeddings }),
        llm,
      }),
      rateLimiter,
    },
    health: { database: async () => {}, redis: async () => {} },
  });
}

/** Parses an SSE body into [event, data] pairs. */
function events(body: string): Array<[string, unknown]> {
  return body
    .split("\n\n")
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      return event && data ? ([event, JSON.parse(data)] as [string, unknown]) : null;
    })
    .filter((e): e is [string, unknown] => e !== null);
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(tmpdir(), "documind-acceptance-"));
  storage = new LocalStorage(storageDir);
});
beforeEach(async () => {
  await resetDatabase(db);
  await redis.flushdb();
});
afterAll(async () => {
  await queue.close();
  await rm(storageDir, { recursive: true, force: true });
  await Promise.allSettled([db.$disconnect(), redis.quit()]);
});

describe("MVP acceptance flow (real Postgres, Redis, BullMQ and disk; fake AI providers)", () => {
  it("register → upload → process → ask → cited answer → reopen → delete → purge", async () => {
    const agent = request.agent(buildApp());

    // Register: the session cookie is kept by the agent.
    const registered = await agent
      .post("/auth/register")
      .set("Origin", TEST_ORIGIN)
      .send({ email: "ada@example.com", password: "correct horse battery", name: "Ada" });
    expect(registered.status).toBe(201);

    // Upload a two-page PDF.
    const pdf = buildPdf([
      ["Brindlewick Mills 2025 summary.", "", "Revenue was 1.4 million euros."],
      ["Mira Tonelli has led the kitchen since 2019."],
    ]);
    const uploaded = await agent.post("/documents").set("Origin", TEST_ORIGIN).attach("file", pdf, { filename: "summary.pdf", contentType: "application/pdf" });
    expect(uploaded.status).toBe(201);
    const documentId = uploaded.body.document.id as string;
    expect(uploaded.body.document.processingStatus).toBe("QUEUED");

    // The worker picks the job BullMQ holds and processes it.
    const jobs = await queue.getJobs(["waiting"]);
    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    const handleJob = createProcessDocumentHandler({
      repo: createPrismaProcessingRepository(db),
      storage,
      extract: extractText,
      embeddings,
      log: silentLogger,
    });
    expect(await handleJob({ id: job.id, data: job.data as DocumentProcessingJobData, attemptsMade: 0, opts: { attempts: 3 } })).toBe("completed");
    const listed = await agent.get("/documents");
    expect(listed.body.documents).toEqual([expect.objectContaining({ id: documentId, processingStatus: "COMPLETED" })]);

    // Ask a question: streamed tokens, then citations pointing at the document and its page.
    const conversation = await agent.post("/conversations").set("Origin", TEST_ORIGIN).send({});
    expect(conversation.status).toBe(201);
    const conversationId = conversation.body.conversation.id as string;
    llm.tokens = ["Mira Tonelli has led the kitchen ", "since 2019 [S1]."];
    const answer = await agent
      .post(`/conversations/${conversationId}/messages`)
      .set("Origin", TEST_ORIGIN)
      .send({ content: "Who leads the kitchen?" })
      .buffer(true)
      .parse((res, done) => {
        let text = "";
        res.on("data", (chunk: Buffer) => (text += chunk.toString()));
        res.on("end", () => done(null, text));
      });
    expect(answer.status).toBe(200);
    const stream = events(answer.body as string);
    expect(stream.map(([name]) => name)).toEqual(["message", "token", "token", "citations", "done"]);
    const citations = stream.find(([name]) => name === "citations")![1] as Array<Record<string, unknown>>;
    expect(citations).toEqual([expect.objectContaining({ label: "S1", documentId, documentTitle: "summary" })]);
    expect(citations[0]!.pageStart).toEqual(expect.any(Number));

    // Reopen later: the conversation, its title and both messages come back.
    const reopened = await agent.get(`/conversations/${conversationId}`);
    expect(reopened.body.conversation.title).toBe("Who leads the kitchen?");
    expect(reopened.body.messages.map((m: { role: string; status: string; content: string }) => [m.role, m.status, m.content])).toEqual([
      ["USER", "COMPLETED", "Who leads the kitchen?"],
      ["ASSISTANT", "COMPLETED", "Mira Tonelli has led the kitchen since 2019 [S1]."],
    ]);

    // Delete the document: hidden at once, purged by the sweeper, the answer keeps its citation.
    expect((await agent.delete(`/documents/${documentId}`).set("Origin", TEST_ORIGIN)).status).toBe(202);
    expect((await agent.get(`/documents/${documentId}`)).status).toBe(404);
    const sweeper = createSweeper({ repo: createPrismaSweeperRepository(db), queue: { getState: async () => "live", enqueue: async () => {} }, storage, log: silentLogger });
    expect(await sweeper.runOnce()).toMatchObject({ purged: 1, errors: 0 });
    expect(await db.document.count()).toBe(0);
    const afterPurge = await agent.get(`/conversations/${conversationId}`);
    expect(afterPurge.body.messages[1].citations).toEqual([expect.objectContaining({ label: "S1", documentId })]);
  });
});
