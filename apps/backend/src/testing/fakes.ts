import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { createApp, type AppDeps } from "../http/app.ts";
import type { RateLimiter } from "../http/middleware/rate-limit.ts";
import type { AuthRepository, AuthUser, NewSession } from "../modules/auth/auth.repository.ts";
import { EmailTakenError } from "../modules/auth/auth.repository.ts";
import { AuthService } from "../modules/auth/auth.service.ts";
import { SessionService } from "../modules/auth/session.service.ts";
import {
  DocumentLimitError,
  type DocumentsRepository,
  type DocumentView,
  type NewDocument,
} from "../modules/documents/documents.repository.ts";
import { DocumentsService } from "../modules/documents/documents.service.ts";
import type { StorageProvider } from "../modules/storage/storage.ts";
import { assertValidKey } from "../modules/storage/storage.ts";
import type { ProcessingQueue } from "../queue/enqueue.ts";
import { ConversationsService } from "../modules/chat/conversations.service.ts";
import { RetrievalService } from "../modules/retrieval/retrieval.service.ts";
import { FakeLlm, FakeRetrievalRepository, InMemoryConversationsRepository } from "./chat-fakes.ts";
import { FakeEmbeddingProvider } from "./processing-fakes.ts";
import type { DocumentProcessingJobData } from "../queue/queues.ts";

interface FakeUser extends AuthUser {
  passwordHash: string;
}
interface FakeWorkspace {
  id: string;
  name: string;
  createdBy: string;
  type: "PERSONAL";
}
interface FakeSession extends NewSession {
  id: string;
  userId: string;
  lastSeenAt: Date;
}

/** In-memory AuthRepository with the same observable behavior as the Prisma one (unique email, cascade-free). */
export class InMemoryAuthRepository implements AuthRepository {
  users: FakeUser[] = [];
  workspaces: FakeWorkspace[] = [];
  sessions: FakeSession[] = [];

  constructor(private readonly now: () => Date) {}

  async registerUser(input: Parameters<AuthRepository["registerUser"]>[0]) {
    if (this.users.some((u) => u.email === input.email)) throw new EmailTakenError();
    const user: FakeUser = { id: randomUUID(), email: input.email, name: input.name, passwordHash: input.passwordHash };
    this.users.push(user);
    this.workspaces.push({ id: randomUUID(), name: input.workspaceName, createdBy: user.id, type: "PERSONAL" });
    await this.createSession(user.id, input.session);
    return { id: user.id, email: user.email, name: user.name };
  }

  async findUserByEmail(email: string) {
    const user = this.users.find((u) => u.email === email);
    return user ? { ...user } : null;
  }

  async findUserWithWorkspace(userId: string) {
    const user = this.users.find((u) => u.id === userId);
    const workspace = this.workspaces.find((w) => w.createdBy === userId);
    if (!user || !workspace) return null;
    return { user: { id: user.id, email: user.email, name: user.name }, workspace: { id: workspace.id, name: workspace.name } };
  }

  async createSession(userId: string, session: NewSession) {
    this.sessions.push({ id: randomUUID(), userId, lastSeenAt: this.now(), ...session });
  }

  async findSessionByTokenHash(tokenHash: string) {
    const session = this.sessions.find((s) => s.tokenHash === tokenHash);
    if (!session) return null;
    const workspace = this.workspaces.find((w) => w.createdBy === session.userId);
    return {
      id: session.id,
      userId: session.userId,
      expiresAt: session.expiresAt,
      lastSeenAt: session.lastSeenAt,
      workspace: workspace ? { id: workspace.id, name: workspace.name } : null,
    };
  }

  async extendSession(sessionId: string, expiresAt: Date, lastSeenAt: Date) {
    const session = this.sessions.find((s) => s.id === sessionId);
    if (session) Object.assign(session, { expiresAt, lastSeenAt });
  }

  async deleteSession(sessionId: string) {
    this.sessions = this.sessions.filter((s) => s.id !== sessionId);
  }

  async deleteSessionByTokenHash(tokenHash: string) {
    this.sessions = this.sessions.filter((s) => s.tokenHash !== tokenHash);
  }
}

/** Fixed-window counter in memory; windows never expire, which is what short tests want. */
export class InMemoryRateLimiter implements RateLimiter {
  counts = new Map<string, number>();

  async hit(key: string, windowSec: number) {
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return { count, resetInSec: windowSec };
  }

  async refund(key: string) {
    const count = this.counts.get(key);
    if (count !== undefined) this.counts.set(key, count - 1);
  }
}

interface FakeDocument extends DocumentView {
  workspaceId: string;
  storageKey: string;
  checksum: string;
  deletedAt: Date | null;
}
interface FakeJob {
  id: string;
  documentId: string;
  status: "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";
  queueJobId: string | null;
}

/** In-memory DocumentsRepository with the same scoping rules as the Prisma one. */
export class InMemoryDocumentsRepository implements DocumentsRepository {
  documents: FakeDocument[] = [];
  jobs: FakeJob[] = [];
  /** Set to make the next createWithJob fail, as a database error would. */
  failNextCreate: Error | null = null;
  private tick = 0;

  private active(workspaceId: string) {
    return this.documents.filter((d) => d.workspaceId === workspaceId && d.deletedAt === null);
  }

  private view(doc: FakeDocument): DocumentView {
    const { workspaceId: _w, storageKey: _s, checksum: _c, deletedAt: _d, ...view } = doc;
    return view;
  }

  async countActive(workspaceId: string) {
    return this.active(workspaceId).length;
  }

  async findByChecksum(workspaceId: string, checksum: string) {
    return this.active(workspaceId).find((d) => d.checksum === checksum)?.id ?? null;
  }

  async createWithJob(doc: NewDocument, maxDocuments: number) {
    if (this.failNextCreate) {
      const err = this.failNextCreate;
      this.failNextCreate = null;
      throw err;
    }
    if (this.active(doc.workspaceId).length >= maxDocuments) throw new DocumentLimitError();
    const { processingJobId, ...fields } = doc;
    const created: FakeDocument = {
      ...fields,
      processingStatus: "QUEUED",
      processingError: null,
      // Strictly increasing so "newest first" is deterministic.
      createdAt: new Date(Date.UTC(2026, 11, 17) + this.tick++ * 1000),
      deletedAt: null,
    };
    this.documents.push(created);
    this.jobs.push({ id: processingJobId, documentId: doc.id, status: "QUEUED", queueJobId: null });
    return this.view(created);
  }

  async setQueueJobId(processingJobId: string, queueJobId: string) {
    const job = this.jobs.find((j) => j.id === processingJobId);
    if (job) job.queueJobId = queueJobId;
  }

  async list(workspaceId: string) {
    return this.active(workspaceId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((d) => this.view(d));
  }

  async get(workspaceId: string, documentId: string) {
    const doc = this.active(workspaceId).find((d) => d.id === documentId);
    return doc ? this.view(doc) : null;
  }

  async softDelete(workspaceId: string, documentId: string) {
    const doc = this.active(workspaceId).find((d) => d.id === documentId);
    if (!doc) return null;
    doc.deletedAt = new Date();
    return { processingJobIds: this.jobs.filter((j) => j.documentId === documentId && (j.status === "QUEUED" || j.status === "PROCESSING")).map((j) => j.id) };
  }
}

/** StorageProvider in memory, with the same key rules as LocalStorage. */
export class InMemoryStorage implements StorageProvider {
  files = new Map<string, Buffer>();

  async write(key: string, bytes: Buffer) {
    assertValidKey(key);
    this.files.set(key, Buffer.from(bytes));
  }

  async read(key: string) {
    assertValidKey(key);
    const bytes = this.files.get(key);
    // Same shape as LocalStorage (fs) so callers can check `code`.
    if (!bytes) throw Object.assign(new Error(`ENOENT: no such file: ${key}`), { code: "ENOENT" });
    return bytes;
  }

  async delete(key: string) {
    assertValidKey(key);
    this.files.delete(key);
  }
}

/** Records enqueued jobs; set `fail` to simulate Redis being down. */
export class FakeProcessingQueue implements ProcessingQueue {
  jobs: DocumentProcessingJobData[] = [];
  removed: string[] = [];
  /** Job ids a worker holds (locked): BullMQ's remove leaves them and resolves 0. */
  running = new Set<string>();
  fail: Error | null = null;

  async enqueueProcessing(job: DocumentProcessingJobData) {
    if (this.fail) throw this.fail;
    this.jobs.push(job);
    return job.processingJobId;
  }

  async removeProcessing(processingJobId: string) {
    if (this.fail) throw this.fail;
    if (this.running.has(processingJobId)) return "kept" as const;
    const before = this.jobs.length;
    this.jobs = this.jobs.filter((j) => j.processingJobId !== processingJobId);
    if (this.jobs.length === before) return "kept" as const;
    this.removed.push(processingJobId);
    return "removed" as const;
  }
}

export const TEST_ORIGIN = "http://localhost:3000";
export const TEST_RATE_LIMIT_SECRET = "test-rate-limit-secret-0123456789abcdef";

export interface TestContext {
  app: Express;
  /** The dependencies the app was built with, for tests that build a variant. */
  deps: AppDeps;
  repo: InMemoryAuthRepository;
  limiter: InMemoryRateLimiter;
  documents: { repo: InMemoryDocumentsRepository; storage: InMemoryStorage; queue: FakeProcessingQueue };
  chat: {
    repo: InMemoryConversationsRepository;
    retrieval: FakeRetrievalRepository;
    embeddings: FakeEmbeddingProvider;
    llm: FakeLlm;
  };
  clock: { now: Date; advanceDays(days: number): void };
}

export interface TestContextOptions {
  secureCookies?: boolean;
  ttlDays?: number;
  maxDocuments?: number;
  maxUploadBytes?: number;
  questionsPerMinute?: number;
}

export function createTestContext(options: TestContextOptions = {}): TestContext {
  const clock = {
    now: new Date(),
    advanceDays(days: number) {
      this.now = new Date(this.now.getTime() + days * 24 * 60 * 60 * 1000);
    },
  };
  const now = () => clock.now;
  const repo = new InMemoryAuthRepository(now);
  const sessions = new SessionService(repo, { ttlDays: options.ttlDays ?? 7, now });
  const limiter = new InMemoryRateLimiter();
  const ok = async () => {};
  const documents = {
    repo: new InMemoryDocumentsRepository(),
    storage: new InMemoryStorage(),
    queue: new FakeProcessingQueue(),
  };
  const chat = {
    repo: new InMemoryConversationsRepository(),
    retrieval: new FakeRetrievalRepository(),
    embeddings: new FakeEmbeddingProvider(),
    llm: new FakeLlm(),
  };
  const deps: AppDeps = {
    config: { appOrigin: TEST_ORIGIN, cookies: { secure: options.secureCookies ?? false }, rateLimitSecret: TEST_RATE_LIMIT_SECRET, trustProxy: ["loopback"] },
    health: { database: ok, redis: ok },
    auth: { service: new AuthService(repo, sessions), sessions, rateLimiter: limiter },
    documents: {
      service: new DocumentsService({ ...documents, maxDocuments: options.maxDocuments ?? 50 }),
      maxUploadBytes: options.maxUploadBytes ?? 20 * 1024 * 1024,
    },
    conversations: {
      service: new ConversationsService({
        repo: chat.repo,
        retrieval: new RetrievalService({ repo: chat.retrieval, embeddings: chat.embeddings }),
        llm: chat.llm,
      }),
      rateLimiter: limiter,
      questionsPerMinute: options.questionsPerMinute,
    },
  };
  return { app: createApp(deps), deps, repo, limiter, clock, documents, chat };
}
