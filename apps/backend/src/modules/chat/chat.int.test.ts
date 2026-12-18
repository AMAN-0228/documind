import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "../../generated/prisma/client.ts";
import { createPrismaClient } from "../../lib/prisma.ts";
import { createTestDb, resetDatabase, testDatabaseUrl } from "../../testing/integration.ts";
import { createPrismaAuthRepository } from "../auth/auth.repository.ts";
import { EMBEDDING_DIMENSIONS, toVectorLiteral } from "../embeddings/embedding-provider.ts";
import { createPrismaRetrievalRepository } from "../retrieval/retrieval.repository.ts";
import { createPrismaConversationsRepository } from "./conversations.repository.ts";

const db = createTestDb();
// Same database, but the planner can't use an exact scan (filter by workspace, then sort): searches
// must walk the HNSW index, as they will once tables are large. Without hnsw.iterative_scan, a
// workspace whose chunks aren't among the index's first candidates would then get too few rows.
const indexOnly = createPrismaClient(
  withOptions(testDatabaseUrl(), "-c enable_seqscan=off -c enable_bitmapscan=off -c enable_sort=off"),
);
const MODEL = "test-model";

beforeEach(async () => {
  await resetDatabase(db);
});
afterAll(async () => {
  await Promise.allSettled([db.$disconnect(), indexOnly.$disconnect()]);
});

function withOptions(url: string, options: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set("options", options);
  return parsed.toString();
}

/** A deterministic pseudo-random unit vector. */
function vector(seed: number): number[] {
  let x = seed * 7919 + 1;
  const v = Array.from({ length: EMBEDDING_DIMENSIONS }, () => {
    x = (x * 48271) % 2147483647;
    return x / 2147483647 - 0.5;
  });
  const norm = Math.hypot(...v);
  return v.map((n) => n / norm);
}

/** `base` nudged by a little noise: very similar to it. */
function near(base: number[], seed: number, noise = 0.05): number[] {
  const n = vector(seed);
  return base.map((b, i) => b + noise * n[i]!);
}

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

async function seedDocument(
  workspaceId: string,
  vectors: number[][],
  options: { title?: string; status?: "COMPLETED" | "PROCESSING"; model?: string; deleted?: boolean } = {},
) {
  const documentId = randomUUID();
  await db.document.create({
    data: {
      id: documentId,
      workspaceId,
      title: options.title ?? "Doc",
      storageKey: `workspaces/${workspaceId}/documents/${documentId}/original.txt`,
      originalFileName: "doc.txt",
      mimeType: "text/plain",
      fileSize: BigInt(1),
      checksum: "c",
      processingStatus: options.status ?? "COMPLETED",
      embeddingModel: options.model ?? MODEL,
      embeddingDimensions: EMBEDDING_DIMENSIONS,
      deletedAt: options.deleted ? new Date() : null,
    },
  });
  for (let start = 0; start < vectors.length; start += 100) {
    const rows = vectors.slice(start, start + 100).map(
      (v, i) =>
        Prisma.sql`(${randomUUID()}::uuid, ${documentId}::uuid, ${workspaceId}::uuid, ${start + i}, ${`chunk ${start + i}`}, 1, 1, 3, ${toVectorLiteral(v)}::vector)`,
    );
    await db.$executeRaw`
      INSERT INTO document_chunks (id, document_id, workspace_id, chunk_index, content, page_start, page_end, token_count, embedding)
      VALUES ${Prisma.join(rows)}`;
  }
  return documentId;
}

describe("retrieval (real Postgres + pgvector)", () => {
  const query = vector(1);
  const search = (workspaceId: string, k = 6, client = db) =>
    createPrismaRetrievalRepository(client).search({ workspaceId, embeddingModel: MODEL, vector: query, k });

  it("returns the nearest chunks of the workspace, most similar first, with citation fields", async () => {
    const { workspaceId } = await seedUser();
    const documentId = await seedDocument(workspaceId, [vector(50), near(query, 2, 0.01), near(query, 3, 0.3)], { title: "Report" });
    const results = await search(workspaceId, 2);
    expect(results.map((r) => r.chunkIndex)).toEqual([1, 2]);
    expect(results[0]).toMatchObject({ documentId, documentTitle: "Report", pageStart: 1, pageEnd: 1, content: "chunk 1" });
    expect(results[0]!.similarity).toBeGreaterThan(results[1]!.similarity);
    expect(results[0]!.similarity).toBeGreaterThan(0.99);
  });

  it("never returns another workspace's, a deleted, an unfinished or another model's chunks", async () => {
    const mine = await seedUser();
    const other = await seedUser();
    const close = [near(query, 10), near(query, 11)];
    await seedDocument(other.workspaceId, close);
    await seedDocument(mine.workspaceId, close, { deleted: true });
    await seedDocument(mine.workspaceId, close, { status: "PROCESSING" });
    await seedDocument(mine.workspaceId, close, { model: "another-model" });
    const visible = await seedDocument(mine.workspaceId, [vector(99)]);

    const results = await search(mine.workspaceId);
    expect(results.map((r) => r.documentId)).toEqual([visible]);
  });

  it("still finds k chunks through the HNSW index when other workspaces' chunks are all closer", async () => {
    const mine = await seedUser();
    const other = await seedUser();
    await seedDocument(other.workspaceId, Array.from({ length: 400 }, (_, i) => near(query, 1_000 + i)));
    await seedDocument(mine.workspaceId, Array.from({ length: 8 }, (_, i) => vector(2_000 + i)));

    const filtered = (select: Prisma.Sql) => Prisma.sql`
      ${select} FROM document_chunks c JOIN documents d ON d.id = c.document_id
      WHERE c.workspace_id = ${mine.workspaceId}::uuid AND d.deleted_at IS NULL
        AND d.processing_status = 'COMPLETED' AND d.embedding_model = ${MODEL}
      ORDER BY c.embedding <=> ${toVectorLiteral(query)}::vector LIMIT 6`;
    // The scenario is real: walking the index without iterative scan finds none of this workspace's chunks.
    const [plan, withoutIterativeScan] = await indexOnly.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL hnsw.iterative_scan = off`;
      return [
        await tx.$queryRaw<{ "QUERY PLAN": string }[]>(filtered(Prisma.sql`EXPLAIN SELECT c.id`)),
        await tx.$queryRaw<{ id: string }[]>(filtered(Prisma.sql`SELECT c.id`)),
      ];
    });
    expect(plan.map((row) => row["QUERY PLAN"]).join("\n")).toMatch(/document_chunks_embedding_hnsw_idx/);
    expect(withoutIterativeScan.length).toBeLessThan(6);

    const results = await search(mine.workspaceId, 6, indexOnly);
    expect(results).toHaveLength(6);
    expect(new Set(results.map((r) => r.chunkId)).size).toBe(6);
  });
});

describe("conversations repository (real Postgres)", () => {
  const repo = createPrismaConversationsRepository(db);

  it("scopes conversations to workspace and user", async () => {
    const ada = await seedUser();
    const bob = await seedUser();
    const conversation = await repo.create(ada, "");
    expect(await repo.get(bob, conversation.id)).toBeNull();
    expect(await repo.get({ workspaceId: ada.workspaceId, userId: bob.userId }, conversation.id)).toBeNull();
    expect(await repo.list(bob)).toEqual([]);
    expect(await repo.delete(bob, conversation.id)).toBe(false);
    expect(await repo.get(ada, conversation.id)).not.toBeNull();
  });

  it("saves messages in order, titles once, keeps citations and builds history from completed exchanges", async () => {
    const ada = await seedUser();
    const conversation = await repo.create(ada, "");
    const citation = {
      label: "S1",
      chunkId: randomUUID(),
      documentId: randomUUID(),
      documentTitle: "Report",
      pageStart: 2,
      pageEnd: 3,
      chunkIndex: 4,
      excerpt: "Revenue grew",
    };
    await repo.addUserMessage({ conversationId: conversation.id, content: "first", titleIfEmpty: "first" });
    await repo.addAssistantMessage({ id: randomUUID(), conversationId: conversation.id, content: "answer [S1]", status: "COMPLETED", citations: [citation] });
    await repo.addUserMessage({ conversationId: conversation.id, content: "second", titleIfEmpty: "second" });
    await repo.addAssistantMessage({ id: randomUUID(), conversationId: conversation.id, content: "partial", status: "FAILED", citations: [] });

    expect((await repo.get(ada, conversation.id))!.title).toBe("first");
    const messages = await repo.listMessages(conversation.id);
    expect(messages.map((m) => [m.role, m.content, m.status])).toEqual([
      ["USER", "first", "COMPLETED"],
      ["ASSISTANT", "answer [S1]", "COMPLETED"],
      ["USER", "second", "COMPLETED"],
      ["ASSISTANT", "partial", "FAILED"],
    ]);
    expect(messages[1]!.citations).toEqual([citation]);
    // The failed exchange ("second" + its FAILED answer) is left out entirely.
    expect(await repo.recentHistory(conversation.id, 6)).toEqual([
      { role: "USER", content: "first" },
      { role: "ASSISTANT", content: "answer [S1]" },
    ]);
  });

  it("lists the most recently active conversation first and cascades messages on delete", async () => {
    const ada = await seedUser();
    const older = await repo.create(ada, "older");
    const newer = await repo.create(ada, "newer");
    await repo.addUserMessage({ conversationId: older.id, content: "bump", titleIfEmpty: "x" });
    expect((await repo.list(ada)).map((c) => c.id)).toEqual([older.id, newer.id]);

    expect(await repo.delete(ada, older.id)).toBe(true);
    expect(await db.message.count({ where: { conversationId: older.id } })).toBe(0);
  });
});
