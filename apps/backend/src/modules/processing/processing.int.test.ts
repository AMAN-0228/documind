import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createBullSweeperQueue } from "../../queue/sweeper-queue.ts";
import { createDocumentProcessingQueue } from "../../queue/queues.ts";
import { InMemoryStorage } from "../../testing/fakes.ts";
import { createTestDb, createTestRedis, resetDatabase } from "../../testing/integration.ts";
import { FakeEmbeddingProvider, fakeVector, silentLogger } from "../../testing/processing-fakes.ts";
import { createPrismaAuthRepository } from "../auth/auth.repository.ts";
import { toVectorLiteral } from "../embeddings/embedding-provider.ts";
import { PROCESSING_MESSAGES } from "./errors.ts";
import { extractText } from "./extract/index.ts";
import { createProcessDocumentHandler } from "./pipeline.ts";
import { createPrismaProcessingRepository, type ProcessingRepository } from "./processing.repository.ts";
import { createPrismaSweeperRepository } from "./sweeper.repository.ts";

const db = createTestDb();
const sweeperRepo = createPrismaSweeperRepository(db);
const redis = createTestRedis();
const queue = createDocumentProcessingQueue(redis);

const TEXT = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} explains detail number ${i} of the topic.`).join("\n\n");

let storage: InMemoryStorage;

beforeEach(async () => {
  await resetDatabase(db);
  await redis.flushdb();
  storage = new InMemoryStorage();
});
afterAll(async () => {
  await queue.close();
  await Promise.allSettled([db.$disconnect(), redis.quit()]);
});

async function seedDocument(text = TEXT) {
  const user = await createPrismaAuthRepository(db).registerUser({
    email: `${randomUUID()}@example.com`,
    passwordHash: "h",
    name: "T",
    workspaceName: "W",
    session: { tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 86_400_000) },
  });
  const workspace = await db.workspace.findUniqueOrThrow({ where: { createdBy: user.id } });
  const documentId = randomUUID();
  const processingJobId = randomUUID();
  const storageKey = `workspaces/${workspace.id}/documents/${documentId}/original.txt`;
  await db.document.create({
    data: {
      id: documentId,
      workspaceId: workspace.id,
      title: "Notes",
      storageKey,
      originalFileName: "notes.txt",
      mimeType: "text/plain",
      fileSize: BigInt(text.length),
      checksum: "c",
      processingStatus: "QUEUED",
    },
  });
  await db.processingJob.create({ data: { id: processingJobId, documentId, status: "QUEUED" } });
  await storage.write(storageKey, Buffer.from(text));
  return { workspaceId: workspace.id, documentId, processingJobId };
}

function run(ids: { documentId: string; processingJobId: string }, repo: ProcessingRepository = createPrismaProcessingRepository(db)) {
  const handler = createProcessDocumentHandler({
    repo,
    storage,
    extract: extractText,
    embeddings: new FakeEmbeddingProvider(),
    log: silentLogger,
    chunkOptions: { targetTokens: 60, overlapTokens: 15 },
  });
  return handler({ id: ids.processingJobId, data: ids, attemptsMade: 0, opts: { attempts: 3 } });
}

const chunkRows = (documentId: string) =>
  db.$queryRaw<{ chunk_index: number; workspace_id: string; dims: number; token_count: number }[]>`
    SELECT chunk_index, workspace_id, vector_dims(embedding) AS dims, token_count
    FROM document_chunks WHERE document_id = ${documentId}::uuid ORDER BY chunk_index`;

describe("processing (real Postgres)", () => {
  it("stores chunks with 768-d vectors and completes document and job together", async () => {
    const ids = await seedDocument();
    expect(await run(ids)).toBe("completed");

    const rows = await chunkRows(ids.documentId);
    expect(rows.length).toBeGreaterThan(2);
    expect(rows.map((r) => r.chunk_index)).toEqual(rows.map((_, i) => i));
    expect(rows.every((r) => r.dims === 768 && r.workspace_id === ids.workspaceId)).toBe(true);

    const doc = await db.document.findUniqueOrThrow({ where: { id: ids.documentId } });
    expect(doc).toMatchObject({
      processingStatus: "COMPLETED",
      processingError: null,
      embeddingModel: "fake-embedding",
      embeddingDimensions: 768,
      pageCount: null,
    });
    const job = await db.processingJob.findUniqueOrThrow({ where: { id: ids.processingJobId } });
    expect(job).toMatchObject({ status: "COMPLETED", attempts: 1 });
    expect(job.completedAt).not.toBeNull();
  });

  it("stores vectors that cosine search finds again", async () => {
    const ids = await seedDocument();
    await run(ids);
    const [first] = await db.$queryRaw<{ content: string }[]>`
      SELECT content FROM document_chunks WHERE document_id = ${ids.documentId}::uuid AND chunk_index = 1`;
    const query = toVectorLiteral(fakeVector(first!.content));
    const [nearest] = await db.$queryRaw<{ chunk_index: number; distance: number }[]>`
      SELECT chunk_index, embedding <=> ${query}::vector AS distance
      FROM document_chunks ORDER BY embedding <=> ${query}::vector LIMIT 1`;
    expect(nearest!.chunk_index).toBe(1);
    expect(nearest!.distance).toBeCloseTo(0, 5);
  });

  it("running the same job again replaces chunks instead of duplicating them", async () => {
    const ids = await seedDocument();
    await run(ids);
    const before = (await chunkRows(ids.documentId)).length;
    // A retry after the completion was lost: the job is PROCESSING again.
    await db.processingJob.update({ where: { id: ids.processingJobId }, data: { status: "PROCESSING" } });
    expect(await run(ids)).toBe("completed");
    expect(await chunkRows(ids.documentId)).toHaveLength(before);
  });

  it("writes no chunks when the document is deleted during processing", async () => {
    const ids = await seedDocument();
    const real = createPrismaProcessingRepository(db);
    const deletingRepo: ProcessingRepository = {
      ...real,
      async completeWithChunks(result) {
        await db.document.update({ where: { id: ids.documentId }, data: { deletedAt: new Date() } });
        return real.completeWithChunks(result);
      },
    };
    expect(await run(ids, deletingRepo)).toBe("deleted-during-processing");
    expect(await chunkRows(ids.documentId)).toHaveLength(0);
  });

  it("ends quietly when the document is purged while it is being processed", async () => {
    const ids = await seedDocument();
    const real = createPrismaProcessingRepository(db);
    const purgingRepo: ProcessingRepository = {
      ...real,
      async completeWithChunks(result) {
        await db.document.update({ where: { id: ids.documentId }, data: { deletedAt: new Date() } });
        await createPrismaSweeperRepository(db).purgeDocument(ids.documentId);
        return real.completeWithChunks(result);
      },
    };
    expect(await run(ids, purgingRepo)).toBe("deleted-during-processing");
    expect(await db.document.count({ where: { id: ids.documentId } })).toBe(0);
    expect(await chunkRows(ids.documentId)).toHaveLength(0);
    // A failure reported afterwards finds nothing to change.
    expect(await real.markFailed(ids.documentId, ids.processingJobId, "late")).toBe(false);
  });

  it("markFailed leaves a document alone once its job has finished (#1)", async () => {
    const ids = await seedDocument();
    await run(ids);
    const repo = createPrismaProcessingRepository(db);
    expect(await repo.markFailed(ids.documentId, ids.processingJobId, "late failure")).toBe(false);
    expect(await db.document.findUniqueOrThrow({ where: { id: ids.documentId } })).toMatchObject({
      processingStatus: "COMPLETED",
      processingError: null,
    });
    expect(await db.processingJob.findUniqueOrThrow({ where: { id: ids.processingJobId } })).toMatchObject({
      status: "COMPLETED",
    });
  });

  it("never deadlocks when a duplicate run starts while chunks are being written (#2)", async () => {
    const ids = await seedDocument();
    const repo = createPrismaProcessingRepository(db);
    const embedded = Array.from({ length: 300 }, (_, i) => ({
      index: i,
      content: `chunk ${i}`,
      pageStart: null,
      pageEnd: null,
      tokenCount: 3,
      embedding: fakeVector(`chunk ${i}`),
    }));
    for (let round = 0; round < 5; round++) {
      await db.processingJob.update({ where: { id: ids.processingJobId }, data: { status: "PROCESSING" } });
      // Both lock the document first, then the job; in the old order this pair could deadlock.
      const results = await Promise.allSettled([
        repo.completeWithChunks({
          documentId: ids.documentId,
          processingJobId: ids.processingJobId,
          chunks: embedded,
          embeddingModel: "fake-embedding",
          embeddingDimensions: 768,
          pageCount: null,
        }),
        repo.markProcessing(ids.documentId, ids.processingJobId),
        sweeperRepo.replaceJob(
          { processingJobId: ids.processingJobId, documentId: ids.documentId, status: "PROCESSING", createdAt: new Date() },
          { maxJobs: 100, failureMessage: "x" },
        ),
      ]);
      expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    }
  });

  it("marks document and job FAILED together for an empty file", async () => {
    const ids = await seedDocument(" \n\n ");
    await expect(run(ids)).rejects.toThrow(PROCESSING_MESSAGES.noText);
    const doc = await db.document.findUniqueOrThrow({ where: { id: ids.documentId } });
    const job = await db.processingJob.findUniqueOrThrow({ where: { id: ids.processingJobId } });
    expect(doc).toMatchObject({ processingStatus: "FAILED", processingError: PROCESSING_MESSAGES.noText });
    expect(job).toMatchObject({ status: "FAILED", errorMessage: PROCESSING_MESSAGES.noText });
  });
});

describe("sweeper repository (real Postgres)", () => {
  const old = new Date(Date.now() - 60 * 60_000);

  it("finds stale QUEUED and stuck PROCESSING jobs of non-deleted documents only", async () => {
    const stale = await seedDocument();
    const fresh = await seedDocument();
    const stuck = await seedDocument();
    const deleted = await seedDocument();
    await db.processingJob.update({ where: { id: stale.processingJobId }, data: { createdAt: old } });
    await db.processingJob.update({
      where: { id: stuck.processingJobId },
      data: { status: "PROCESSING", startedAt: old },
    });
    await db.processingJob.update({ where: { id: deleted.processingJobId }, data: { createdAt: old } });
    await db.document.update({ where: { id: deleted.documentId }, data: { deletedAt: new Date() } });

    const found = await sweeperRepo.findCandidates({
      queuedBefore: new Date(Date.now() - 2 * 60_000),
      processingBefore: new Date(Date.now() - 15 * 60_000),
      limit: 10,
    });
    expect(found.map((c) => c.processingJobId).sort()).toEqual([stale.processingJobId, stuck.processingJobId].sort());
    expect(found.find((c) => c.processingJobId === stuck.processingJobId)!.status).toBe("PROCESSING");
    expect(found.some((c) => c.processingJobId === fresh.processingJobId)).toBe(false);
  });

  it("replaces a stuck job with a new QUEUED row, then gives up after 3 rows", async () => {
    const ids = await seedDocument();
    await db.processingJob.update({ where: { id: ids.processingJobId }, data: { status: "PROCESSING" } });
    await db.document.update({ where: { id: ids.documentId }, data: { processingStatus: "PROCESSING" } });
    const options = { maxJobs: 3, failureMessage: PROCESSING_MESSAGES.failedAfterRetries };

    const candidate = { processingJobId: ids.processingJobId, documentId: ids.documentId, status: "PROCESSING" as const, createdAt: new Date() };
    const first = await sweeperRepo.replaceJob(candidate, options);
    expect(first).toEqual({ replacedBy: expect.any(String) });
    const replacedBy = (first as { replacedBy: string }).replacedBy;
    expect(await db.processingJob.findUniqueOrThrow({ where: { id: ids.processingJobId } })).toMatchObject({ status: "FAILED" });
    expect(await db.processingJob.findUniqueOrThrow({ where: { id: replacedBy } })).toMatchObject({ status: "QUEUED" });
    expect(await db.document.findUniqueOrThrow({ where: { id: ids.documentId } })).toMatchObject({ processingStatus: "QUEUED" });

    // The same stale candidate again is a no-op.
    expect(await sweeperRepo.replaceJob(candidate, options)).toBe("skipped");

    const queued = (processingJobId: string) => ({ processingJobId, documentId: ids.documentId, status: "QUEUED" as const, createdAt: new Date() });
    const second = (await sweeperRepo.replaceJob(queued(replacedBy), options)) as { replacedBy: string };
    expect(await sweeperRepo.replaceJob(queued(second.replacedBy), options)).toBe("exhausted");
    expect(await db.document.findUniqueOrThrow({ where: { id: ids.documentId } })).toMatchObject({
      processingStatus: "FAILED",
      processingError: PROCESSING_MESSAGES.failedAfterRetries,
    });
    expect(await db.processingJob.count({ where: { documentId: ids.documentId } })).toBe(3);
  });

  it("pages through candidates with a cursor, including ties on created_at (#3)", async () => {
    const seeded = [];
    for (let i = 0; i < 5; i++) seeded.push(await seedDocument());
    // Three share one timestamp, so the cursor must also order by id.
    const times = [old, old, old, new Date(old.getTime() + 1000), new Date(old.getTime() + 2000)];
    for (const [i, ids] of seeded.entries()) {
      await db.processingJob.update({ where: { id: ids.processingJobId }, data: { createdAt: times[i] } });
    }
    const input = { queuedBefore: new Date(Date.now() - 60_000), processingBefore: new Date(Date.now() - 60_000), limit: 2 };
    const seen: string[] = [];
    let after;
    for (;;) {
      const page = await sweeperRepo.findCandidates({ ...input, after });
      seen.push(...page.map((c) => c.processingJobId));
      const last = page.at(-1);
      if (!last || page.length < input.limit) break;
      after = { createdAt: last.createdAt, processingJobId: last.processingJobId };
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });

  it("does not replace the job of a deleted document", async () => {
    const ids = await seedDocument();
    await db.document.update({ where: { id: ids.documentId }, data: { deletedAt: new Date() } });
    const result = await sweeperRepo.replaceJob(
      { processingJobId: ids.processingJobId, documentId: ids.documentId, status: "QUEUED", createdAt: new Date() },
      { maxJobs: 3, failureMessage: "x" },
    );
    expect(result).toBe("skipped");
    expect(await db.processingJob.count({ where: { documentId: ids.documentId } })).toBe(1);
  });

  it("deletes only expired sessions", async () => {
    await seedDocument(); // one live session
    const user = await db.user.findFirstOrThrow();
    await db.session.create({ data: { userId: user.id, tokenHash: "expired", expiresAt: new Date(Date.now() - 1000) } });
    expect(await sweeperRepo.deleteExpiredSessions(new Date())).toBe(1);
    expect(await db.session.count()).toBe(1);
  });
});

describe("sweeper queue (real Redis)", () => {
  it("reports a waiting job as live and an unknown or removed one as missing", async () => {
    const sweeperQueue = createBullSweeperQueue(queue);
    const jobId = randomUUID();
    expect(await sweeperQueue.getState(jobId)).toBe("missing");
    await sweeperQueue.enqueue({ documentId: randomUUID(), processingJobId: jobId });
    expect(await sweeperQueue.getState(jobId)).toBe("live");
    // Enqueueing the same id again is a no-op (D-27).
    await sweeperQueue.enqueue({ documentId: randomUUID(), processingJobId: jobId });
    expect(await queue.getJobCounts("waiting")).toEqual({ waiting: 1 });
    await (await queue.getJob(jobId))!.remove();
    expect(await sweeperQueue.getState(jobId)).toBe("missing");
  });
});
