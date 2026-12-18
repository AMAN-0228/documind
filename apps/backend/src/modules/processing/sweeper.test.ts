import { beforeEach, describe, expect, it } from "vitest";
import { silentLogger } from "../../testing/processing-fakes.ts";
import type { DocumentProcessingJobData } from "../../queue/queues.ts";
import { PROCESSING_MESSAGES } from "./errors.ts";
import { InMemoryStorage } from "../../testing/fakes.ts";
import type { DeletedCursor, DeletedDocument, ReplaceResult, SweepCandidate, SweepCursor, SweeperRepository } from "./sweeper.repository.ts";
import { createSweeper, type QueueJobState, type SweeperQueue } from "./sweeper.ts";

class FakeSweeperRepo implements SweeperRepository {
  /** Sorted oldest first; pages are served after the cursor like the Prisma repository. */
  candidates: SweepCandidate[] = [];
  queries = 0;
  replaceResult: ReplaceResult = { replacedBy: "job-new" };
  replaced: Array<{ candidate: SweepCandidate; maxJobs: number; failureMessage: string }> = [];
  queueJobIds: string[] = [];
  lastQuery: { queuedBefore: Date; processingBefore: Date; limit: number } | null = null;
  expired = 0;
  sessionsError: Error | null = null;

  candidatesError: Error | null = null;
  async findCandidates(input: { queuedBefore: Date; processingBefore: Date; limit: number; after?: SweepCursor }) {
    if (this.candidatesError) throw this.candidatesError;
    this.lastQuery = { queuedBefore: input.queuedBefore, processingBefore: input.processingBefore, limit: input.limit };
    this.queries++;
    const after = input.after;
    const start = after
      ? this.candidates.findIndex(
          (c) =>
            c.createdAt > after.createdAt ||
            (c.createdAt.getTime() === after.createdAt.getTime() && c.processingJobId > after.processingJobId),
        )
      : 0;
    return start < 0 ? [] : this.candidates.slice(start, start + input.limit);
  }
  async replaceJob(candidate: SweepCandidate, options: { maxJobs: number; failureMessage: string }) {
    this.replaced.push({ candidate, ...options });
    return this.replaceResult;
  }
  async setQueueJobId(id: string) {
    this.queueJobIds.push(id);
  }
  async deleteExpiredSessions() {
    if (this.sessionsError) throw this.sessionsError;
    return this.expired;
  }
  /** Soft-deleted documents still in the database. */
  deleted: DeletedDocument[] = [];
  purgedIds: string[] = [];
  /** Kept in (deleted_at, id) order; pages are served after the cursor like the Prisma repository. */
  async findDeletedDocuments({ limit, after }: { limit: number; after?: DeletedCursor }) {
    const start = after ? this.deleted.findIndex((d) => d.documentId === after.documentId) + 1 : 0;
    return this.deleted.slice(start, start + limit);
  }
  async purgeDocument(documentId: string) {
    const before = this.deleted.length;
    this.deleted = this.deleted.filter((d) => d.documentId !== documentId);
    if (this.deleted.length === before) return false;
    this.purgedIds.push(documentId);
    return true;
  }
}

class FakeSweeperQueue implements SweeperQueue {
  states = new Map<string, QueueJobState>();
  enqueued: DocumentProcessingJobData[] = [];
  failEnqueue = false;
  async getState(jobId: string) {
    return this.states.get(jobId) ?? "missing";
  }
  async enqueue(job: DocumentProcessingJobData) {
    if (this.failEnqueue) throw new Error("Redis down");
    this.enqueued.push(job);
  }
}

const NOW = new Date("2026-12-18T12:00:00Z");
let repo: FakeSweeperRepo;
let queue: FakeSweeperQueue;
let storage: InMemoryStorage;
const sweeper = () => createSweeper({ repo, queue, storage, log: silentLogger }, { now: () => NOW });

const T0 = new Date("2026-12-18T10:00:00Z");
const queued: SweepCandidate = { processingJobId: "job-q", documentId: "doc-q", status: "QUEUED", createdAt: T0 };
const processing: SweepCandidate = { processingJobId: "job-p", documentId: "doc-p", status: "PROCESSING", createdAt: T0 };

/** n candidates, oldest first, one second apart. */
const many = (n: number, prefix: string): SweepCandidate[] =>
  Array.from({ length: n }, (_, i) => ({
    processingJobId: `${prefix}-${String(i).padStart(4, "0")}`,
    documentId: `doc-${prefix}-${i}`,
    status: "QUEUED" as const,
    createdAt: new Date(T0.getTime() + i * 1000),
  }));

beforeEach(() => {
  repo = new FakeSweeperRepo();
  queue = new FakeSweeperQueue();
  storage = new InMemoryStorage();
});

describe("sweeper", () => {
  it("looks for jobs queued over 2 minutes or processing over 15 minutes", async () => {
    await sweeper().runOnce();
    expect(repo.lastQuery).toEqual({
      queuedBefore: new Date("2026-12-18T11:58:00Z"),
      processingBefore: new Date("2026-12-18T11:45:00Z"),
      limit: 100,
    });
  });

  it("reaches a stuck job behind a backlog of live jobs by paging", async () => {
    const live = many(250, "live");
    for (const c of live) queue.states.set(c.processingJobId, "live");
    const stuck = { ...queued, processingJobId: "stuck", createdAt: new Date(T0.getTime() + 999_000) };
    repo.candidates = [...live, stuck];
    const report = await sweeper().runOnce();
    expect(report).toMatchObject({ checked: 251, requeued: 1 });
    expect(queue.enqueued).toEqual([{ documentId: stuck.documentId, processingJobId: "stuck" }]);
    expect(repo.queries).toBe(3);
  });

  it("checks at most maxPerRun candidates per run", async () => {
    repo.candidates = many(30, "q");
    const s = createSweeper({ repo, queue, storage, log: silentLogger }, { now: () => NOW, batchSize: 10, maxPerRun: 25 });
    const report = await s.runOnce();
    expect(report.checked).toBe(25);
    expect(queue.enqueued).toHaveLength(25);
  });

  it("leaves jobs BullMQ still has alone", async () => {
    repo.candidates = [queued, processing];
    queue.states.set("job-q", "live").set("job-p", "live");
    const report = await sweeper().runOnce();
    expect(report).toMatchObject({ requeued: 0, replaced: 0 });
    expect(queue.enqueued).toEqual([]);
    expect(repo.replaced).toEqual([]);
  });

  it("re-enqueues a QUEUED job the queue never got, under the same id", async () => {
    repo.candidates = [queued];
    const report = await sweeper().runOnce();
    expect(report.requeued).toBe(1);
    expect(queue.enqueued).toEqual([{ documentId: "doc-q", processingJobId: "job-q" }]);
    expect(repo.queueJobIds).toEqual(["job-q"]);
  });

  it("replaces a PROCESSING job the queue lost with a new job row", async () => {
    repo.candidates = [processing];
    const report = await sweeper().runOnce();
    expect(report.replaced).toBe(1);
    expect(repo.replaced[0]).toEqual({
      candidate: processing,
      maxJobs: 3,
      failureMessage: PROCESSING_MESSAGES.failedAfterRetries,
    });
    expect(queue.enqueued).toEqual([{ documentId: "doc-p", processingJobId: "job-new" }]);
    expect(repo.queueJobIds).toEqual(["job-new"]);
  });

  it("replaces a job BullMQ finished while the database still shows it running", async () => {
    repo.candidates = [queued];
    queue.states.set("job-q", "finished");
    await sweeper().runOnce();
    expect(repo.replaced).toHaveLength(1);
    expect(queue.enqueued[0]!.processingJobId).toBe("job-new");
  });

  it("enqueues nothing once a document has no attempts left", async () => {
    repo.candidates = [processing];
    repo.replaceResult = "exhausted";
    const report = await sweeper().runOnce();
    expect(report.exhausted).toBe(1);
    expect(queue.enqueued).toEqual([]);
  });

  it("enqueues nothing when the job changed in the meantime", async () => {
    repo.candidates = [processing];
    repo.replaceResult = "skipped";
    const report = await sweeper().runOnce();
    expect(report).toMatchObject({ replaced: 0, exhausted: 0 });
    expect(queue.enqueued).toEqual([]);
  });

  it("keeps going after one job fails, and still cleans sessions", async () => {
    repo.candidates = [queued, { ...queued, processingJobId: "job-q2", documentId: "doc-q2", createdAt: new Date(T0.getTime() + 1) }];
    repo.expired = 4;
    queue.failEnqueue = true;
    const report = await sweeper().runOnce();
    expect(report).toMatchObject({ errors: 2, expiredSessions: 4 });
  });

  it("reports a session-cleanup failure without throwing", async () => {
    repo.sessionsError = new Error("db down");
    await expect(sweeper().runOnce()).resolves.toMatchObject({ errors: 1 });
  });

  it("never runs twice at once", async () => {
    const s = sweeper();
    const [a, b] = [s.runOnce(), s.runOnce()];
    expect(a).toBe(b);
    await a;
  });

  it("stops its timer", async () => {
    const s = createSweeper({ repo, queue, storage, log: silentLogger }, { intervalMs: 5, now: () => NOW });
    s.start();
    await new Promise((r) => setTimeout(r, 30));
    await s.stop();
    const runs = repo.lastQuery;
    repo.lastQuery = null;
    await new Promise((r) => setTimeout(r, 30));
    expect(runs).not.toBeNull();
    expect(repo.lastQuery).toBeNull();
  });
});

describe("purging deleted documents", () => {
  const doc = (id: string): DeletedDocument => ({ documentId: id, storageKey: `workspaces/w/documents/${id}/original.pdf`, deletedAt: T0 });

  it("deletes the file, then the row", async () => {
    repo.deleted = [doc("d1"), doc("d2")];
    await storage.write(doc("d1").storageKey, Buffer.from("a"));
    await storage.write(doc("d2").storageKey, Buffer.from("b"));
    const report = await sweeper().runOnce();
    expect(report.purged).toBe(2);
    expect(repo.purgedIds).toEqual(["d1", "d2"]);
    expect(storage.files.size).toBe(0);
  });

  it("purges a document whose file is already gone", async () => {
    repo.deleted = [doc("d1")];
    expect((await sweeper().runOnce()).purged).toBe(1);
  });

  it("keeps the row when the file can't be deleted, and retries on the next run", async () => {
    repo.deleted = [doc("d1"), doc("d2")];
    const realDelete = storage.delete.bind(storage);
    storage.delete = async (key) => {
      if (key.includes("d1")) throw new Error("EACCES: permission denied");
      return realDelete(key);
    };
    const first = await sweeper().runOnce();
    expect(first).toMatchObject({ purged: 1, errors: 1 });
    expect(repo.deleted.map((d) => d.documentId)).toEqual(["d1"]);

    storage.delete = realDelete;
    expect((await sweeper().runOnce()).purged).toBe(1);
    expect(repo.deleted).toEqual([]);
  });

  it("is harmless to repeat", async () => {
    repo.deleted = [doc("d1")];
    await sweeper().runOnce();
    const again = await sweeper().runOnce();
    expect(again).toMatchObject({ purged: 0, errors: 0 });
  });

  it("purges at most purgePerRun documents per run", async () => {
    repo.deleted = Array.from({ length: 5 }, (_, i) => doc(`d${i}`));
    const s = createSweeper({ repo, queue, storage, log: silentLogger }, { now: () => NOW, purgePerRun: 3 });
    expect((await s.runOnce()).purged).toBe(3);
    expect(repo.deleted).toHaveLength(2);
  });

  it("pages past documents that keep failing, so they don't block the rest", async () => {
    repo.deleted = [...Array.from({ length: 4 }, (_, i) => doc(`bad${i}`)), doc("good1"), doc("good2")];
    storage.delete = async (key) => {
      if (key.includes("bad")) throw new Error("EACCES: permission denied");
    };
    const s = createSweeper({ repo, queue, storage, log: silentLogger }, { now: () => NOW, purgePerRun: 2 });
    expect(await s.runOnce()).toMatchObject({ purged: 2, errors: 4 });
    expect(repo.purgedIds).toEqual(["good1", "good2"]);
  });

  it("stops looking after purgeScanPerRun documents", async () => {
    repo.deleted = [...Array.from({ length: 5 }, (_, i) => doc(`bad${i}`)), doc("good")];
    storage.delete = async () => {
      throw new Error("EACCES: permission denied");
    };
    const s = createSweeper({ repo, queue, storage, log: silentLogger }, { now: () => NOW, purgePerRun: 2, purgeScanPerRun: 3 });
    expect(await s.runOnce()).toMatchObject({ purged: 0, errors: 3 });
  });

  it("still purges when the job checks and session cleanup fail", async () => {
    repo.candidates = [queued];
    repo.candidatesError = new Error("db hiccup");
    repo.sessionsError = new Error("db hiccup");
    repo.deleted = [doc("d1")];
    expect(await sweeper().runOnce()).toMatchObject({ purged: 1, errors: 2 });
  });
});
