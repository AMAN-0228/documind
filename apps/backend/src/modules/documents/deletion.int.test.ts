import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "../../generated/prisma/client.ts";
import { createTestDb, resetDatabase } from "../../testing/integration.ts";
import { silentLogger } from "../../testing/processing-fakes.ts";
import { createPrismaAuthRepository } from "../auth/auth.repository.ts";
import { createPrismaConversationsRepository } from "../chat/conversations.repository.ts";
import { EMBEDDING_DIMENSIONS, toVectorLiteral } from "../embeddings/embedding-provider.ts";
import { createPrismaSweeperRepository } from "../processing/sweeper.repository.ts";
import { createSweeper } from "../processing/sweeper.ts";
import { createPrismaRetrievalRepository } from "../retrieval/retrieval.repository.ts";
import { LocalStorage } from "../storage/local-storage.ts";
import { createPrismaDocumentsRepository } from "./documents.repository.ts";

const db = createTestDb();
const documents = createPrismaDocumentsRepository(db);
const MODEL = "test-model";

let root: string;
let storage: LocalStorage;

beforeEach(async () => {
  await resetDatabase(db);
  root = await mkdtemp(path.join(tmpdir(), "documind-deletion-"));
  storage = new LocalStorage(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
afterAll(async () => {
  await db.$disconnect();
});

const unitVector = (hot: number) => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === hot ? 1 : 0));

async function seedUser() {
  const user = await createPrismaAuthRepository(db).registerUser({
    email: `${randomUUID()}@example.com`,
    passwordHash: "h",
    name: "T",
    workspaceName: "W",
    session: { tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 86_400_000) },
  });
  const workspace = await db.workspace.findUniqueOrThrow({ where: { createdBy: user.id } });
  return { userId: user.id, workspaceId: workspace.id };
}

/** A COMPLETED document with a stored file, two chunks and a finished job, plus an unfinished job. */
async function seedDocument(workspaceId: string) {
  const documentId = randomUUID();
  const storageKey = `workspaces/${workspaceId}/documents/${documentId}/original.txt`;
  await storage.write(storageKey, Buffer.from("text"));
  await db.document.create({
    data: {
      id: documentId,
      workspaceId,
      title: "Report",
      storageKey,
      originalFileName: "report.txt",
      mimeType: "text/plain",
      fileSize: BigInt(4),
      checksum: randomUUID(),
      processingStatus: "COMPLETED",
      embeddingModel: MODEL,
      embeddingDimensions: EMBEDDING_DIMENSIONS,
    },
  });
  const rows = [0, 1].map(
    (i) =>
      Prisma.sql`(${randomUUID()}::uuid, ${documentId}::uuid, ${workspaceId}::uuid, ${i}, ${`chunk ${i}`}, NULL, NULL, 3, ${toVectorLiteral(unitVector(i))}::vector)`,
  );
  await db.$executeRaw`
    INSERT INTO document_chunks (id, document_id, workspace_id, chunk_index, content, page_start, page_end, token_count, embedding)
    VALUES ${Prisma.join(rows)}`;
  const finishedJob = randomUUID();
  const queuedJob = randomUUID();
  await db.processingJob.create({ data: { id: finishedJob, documentId, status: "COMPLETED" } });
  await db.processingJob.create({ data: { id: queuedJob, documentId, status: "QUEUED" } });
  return { documentId, storageKey, queuedJob };
}

const counts = async (documentId: string) => ({
  documents: await db.document.count({ where: { id: documentId } }),
  jobs: await db.processingJob.count({ where: { documentId } }),
  chunks: Number(
    (await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM document_chunks WHERE document_id = ${documentId}::uuid`)[0]!.n,
  ),
});

function sweeper() {
  return createSweeper(
    {
      repo: createPrismaSweeperRepository(db),
      queue: { getState: async () => "live", enqueue: async () => {} },
      storage,
      log: silentLogger,
    },
    {},
  );
}

describe("soft delete (real Postgres)", () => {
  it("is scoped to the workspace, happens once, and returns the unfinished jobs", async () => {
    const ada = await seedUser();
    const bob = await seedUser();
    const doc = await seedDocument(ada.workspaceId);

    expect(await documents.softDelete(bob.workspaceId, doc.documentId)).toBeNull();
    expect(await documents.get(ada.workspaceId, doc.documentId)).not.toBeNull();

    expect(await documents.softDelete(ada.workspaceId, doc.documentId)).toEqual({ processingJobIds: [doc.queuedJob] });
    expect(await documents.softDelete(ada.workspaceId, doc.documentId)).toBeNull();
    expect(await documents.get(ada.workspaceId, doc.documentId)).toBeNull();
    expect(await documents.list(ada.workspaceId)).toEqual([]);
    expect(await documents.countActive(ada.workspaceId)).toBe(0);
  });

  it("removes the document from retrieval at once, before it is purged", async () => {
    const ada = await seedUser();
    const doc = await seedDocument(ada.workspaceId);
    const search = () =>
      createPrismaRetrievalRepository(db).search({ workspaceId: ada.workspaceId, embeddingModel: MODEL, vector: unitVector(0), k: 6 });
    expect(await search()).toHaveLength(2);

    await documents.softDelete(ada.workspaceId, doc.documentId);
    expect(await search()).toEqual([]);
    expect((await counts(doc.documentId)).chunks).toBe(2); // still there until the purge
  });
});

describe("purge (real Postgres + disk)", () => {
  it("deletes the file, the document, its chunks and its jobs; never a live document; safe to repeat", async () => {
    const ada = await seedUser();
    const deleted = await seedDocument(ada.workspaceId);
    const kept = await seedDocument(ada.workspaceId);
    await documents.softDelete(ada.workspaceId, deleted.documentId);

    const report = await sweeper().runOnce();
    expect(report).toMatchObject({ purged: 1, errors: 0 });
    expect(await counts(deleted.documentId)).toEqual({ documents: 0, jobs: 0, chunks: 0 });
    await expect(storage.read(deleted.storageKey)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readdir(path.join(root, "workspaces", ada.workspaceId, "documents"))).toEqual([kept.documentId]);

    expect(await counts(kept.documentId)).toEqual({ documents: 1, jobs: 2, chunks: 2 });
    expect((await storage.read(kept.storageKey)).toString()).toBe("text");

    expect(await sweeper().runOnce()).toMatchObject({ purged: 0, errors: 0 });
  });

  it("pages past a document whose file can't be deleted (same deleted_at too)", async () => {
    const ada = await seedUser();
    const stuck = await seedDocument(ada.workspaceId);
    await seedDocument(ada.workspaceId);
    await seedDocument(ada.workspaceId);
    const same = new Date();
    await db.document.updateMany({ where: { workspaceId: ada.workspaceId }, data: { deletedAt: same } });
    const failing = {
      delete: async (key: string) => {
        if (key === stuck.storageKey) throw new Error("EACCES: permission denied");
        return storage.delete(key);
      },
    };
    const s = createSweeper(
      { repo: createPrismaSweeperRepository(db), queue: { getState: async () => "live", enqueue: async () => {} }, storage: failing, log: silentLogger },
      { purgePerRun: 1 },
    );
    expect(await s.runOnce()).toMatchObject({ purged: 1 });
    expect(await s.runOnce()).toMatchObject({ purged: 1 });
    expect(await db.document.findMany({ select: { id: true } })).toEqual([{ id: stuck.documentId }]);
  });

  it("purges a document whose file is already missing", async () => {
    const ada = await seedUser();
    const doc = await seedDocument(ada.workspaceId);
    await storage.delete(doc.storageKey);
    await documents.softDelete(ada.workspaceId, doc.documentId);
    expect(await sweeper().runOnce()).toMatchObject({ purged: 1, errors: 0 });
  });

  it("keeps answers and their citation snapshots after the source is purged (D-21)", async () => {
    const ada = await seedUser();
    const doc = await seedDocument(ada.workspaceId);
    const conversations = createPrismaConversationsRepository(db);
    const conversation = await conversations.create(ada, "");
    await conversations.addUserMessage({ conversationId: conversation.id, content: "q", titleIfEmpty: "q" });
    const citation = {
      label: "S1",
      chunkId: randomUUID(),
      documentId: doc.documentId,
      documentTitle: "Report",
      pageStart: null,
      pageEnd: null,
      chunkIndex: 0,
      excerpt: "chunk 0",
    };
    await conversations.addAssistantMessage({ id: randomUUID(), conversationId: conversation.id, content: "a [S1]", status: "COMPLETED", citations: [citation] });

    await documents.softDelete(ada.workspaceId, doc.documentId);
    await sweeper().runOnce();

    const messages = await conversations.listMessages(conversation.id);
    expect(messages.map((m) => m.content)).toEqual(["q", "a [S1]"]);
    expect(messages[1]!.citations).toEqual([citation]);
  });
});
