import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBullProcessingQueue } from "../../queue/enqueue.ts";
import { createDocumentProcessingQueue } from "../../queue/queues.ts";
import { createTestDb, createTestRedis, resetDatabase } from "../../testing/integration.ts";
import { createPrismaAuthRepository } from "../auth/auth.repository.ts";
import { LocalStorage } from "../storage/local-storage.ts";
import { createPrismaDocumentsRepository } from "./documents.repository.ts";
import { DocumentsService } from "./documents.service.ts";

const db = createTestDb();
const redis = createTestRedis();
const queue = createDocumentProcessingQueue(redis);
const log = pino({ level: "silent" });
let storageDir: string;

const pdf = (marker: string) => ({ originalName: "report.pdf", mimeType: "application/pdf", bytes: Buffer.from(`%PDF-1.7\n% ${marker}\n`) });

function service(maxDocuments = 50) {
  return new DocumentsService({
    repo: createPrismaDocumentsRepository(db),
    storage: new LocalStorage(storageDir),
    queue: createBullProcessingQueue(queue),
    maxDocuments,
  });
}

async function workspaceFor(email: string): Promise<string> {
  const user = await createPrismaAuthRepository(db).registerUser({
    email,
    passwordHash: "h",
    name: "T",
    workspaceName: "W",
    session: { tokenHash: `hash-${email}`, expiresAt: new Date(Date.now() + 86_400_000) },
  });
  const ws = await db.workspace.findUniqueOrThrow({ where: { createdBy: user.id } });
  return ws.id;
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(tmpdir(), "documind-int-"));
});
beforeEach(async () => {
  await resetDatabase(db);
  await redis.flushdb();
});
afterEach(async () => {
  await rm(storageDir, { recursive: true, force: true });
});
afterAll(async () => {
  await queue.close();
  await Promise.allSettled([db.$disconnect(), redis.quit()]);
});

describe("upload (real Postgres, Redis and disk)", () => {
  it("creates QUEUED document and job rows, a BullMQ job with the same id, and the file on disk", async () => {
    const workspaceId = await workspaceFor("ada@example.com");
    const { document } = await service().upload(workspaceId, pdf("a"), log);

    const row = await db.document.findUniqueOrThrow({ where: { id: document.id } });
    expect(row).toMatchObject({ workspaceId, processingStatus: "QUEUED", fileSize: BigInt(pdf("a").bytes.length) });
    expect(await readFile(path.join(storageDir, row.storageKey))).toEqual(pdf("a").bytes);

    const job = await db.processingJob.findFirstOrThrow({ where: { documentId: document.id } });
    expect(job).toMatchObject({ status: "QUEUED", queueJobId: job.id });

    const queued = await queue.getJob(job.id);
    expect(queued?.data).toEqual({ documentId: document.id, processingJobId: job.id });
  });

  it("enqueueing the same job id twice doesn't create a second job (sweeper-safe, D-27)", async () => {
    const workspaceId = await workspaceFor("ada@example.com");
    const { document } = await service().upload(workspaceId, pdf("a"), log);
    const job = await db.processingJob.findFirstOrThrow({ where: { documentId: document.id } });

    await createBullProcessingQueue(queue).enqueueProcessing({ documentId: document.id, processingJobId: job.id });
    expect(await queue.count()).toBe(1); // waiting + delayed: still the one job
  });

  it("lets only one of two parallel uploads through at the document limit", async () => {
    const workspaceId = await workspaceFor("ada@example.com");
    const docs = service(1);
    const results = await Promise.allSettled([docs.upload(workspaceId, pdf("1"), log), docs.upload(workspaceId, pdf("2"), log)]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.status === "rejected" && rejected.reason).toMatchObject({ status: 409, code: "DOCUMENT_LIMIT" });
    expect(await db.document.count({ where: { workspaceId } })).toBe(1);
    expect(await db.processingJob.count()).toBe(1);
  });

  it("scopes reads to the workspace and hides deleted documents", async () => {
    const ada = await workspaceFor("ada@example.com");
    const grace = await workspaceFor("grace@example.com");
    const docs = service();
    const first = await docs.upload(ada, pdf("1"), log);
    const second = await docs.upload(ada, pdf("2"), log);
    const graces = await docs.upload(grace, pdf("3"), log);
    await db.document.update({ where: { id: first.document.id }, data: { deletedAt: new Date() } });

    expect((await docs.list(ada)).map((d) => d.id)).toEqual([second.document.id]);
    await expect(docs.get(ada, graces.document.id)).rejects.toMatchObject({ status: 404 });
    await expect(docs.get(ada, first.document.id)).rejects.toMatchObject({ status: 404 });
  });

  it("reports duplicates only within the workspace", async () => {
    const ada = await workspaceFor("ada@example.com");
    const grace = await workspaceFor("grace@example.com");
    const docs = service();
    const first = await docs.upload(ada, pdf("same"), log);
    expect((await docs.upload(ada, pdf("same"), log)).duplicateOf).toBe(first.document.id);
    expect((await docs.upload(grace, pdf("same"), log)).duplicateOf).toBeUndefined();
  });
});
