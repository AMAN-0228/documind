import request from "supertest";
import { describe, expect, it } from "vitest";
import { createTestContext, type TestContext, type TestContextOptions } from "../../testing/fakes.ts";

const PDF = "application/pdf";
const pdf = (marker = "a") => Buffer.from(`%PDF-1.7\n% ${marker}\n`);

interface Account {
  cookie: string;
  workspaceId: string;
}

async function signUp(ctx: TestContext, email: string): Promise<Account> {
  const res = await request(ctx.app).post("/auth/register").send({ email, password: "a-long-password", name: "Test" });
  expect(res.status).toBe(201);
  const cookie = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("dm_session="))?.split(";")[0];
  const workspaceId = ctx.repo.workspaces.find((w) => w.createdBy === res.body.user.id)?.id;
  if (!cookie || !workspaceId) throw new Error("sign-up failed");
  return { cookie, workspaceId };
}

async function setup(options: TestContextOptions = {}) {
  const ctx = createTestContext(options);
  const ada = await signUp(ctx, "ada@example.com");
  return { ctx, ada };
}

function upload(ctx: TestContext, account: Account, bytes: Buffer, filename = "report.pdf", contentType = PDF) {
  return request(ctx.app).post("/documents").set("Cookie", account.cookie).attach("file", bytes, { filename, contentType });
}

describe("authentication", () => {
  it("requires a session for every documents route", async () => {
    const { ctx } = await setup();
    expect((await request(ctx.app).get("/documents")).status).toBe(401);
    expect((await request(ctx.app).get("/documents/00000000-0000-4000-8000-000000000000")).status).toBe(401);
    const res = await request(ctx.app).post("/documents").attach("file", pdf(), { filename: "a.pdf", contentType: PDF });
    expect(res.status).toBe(401);
    expect(ctx.documents.storage.files.size).toBe(0);
  });

  it("answers 401 for unknown routes without a session and 404 with one (deny by default)", async () => {
    const { ctx, ada } = await setup();
    expect((await request(ctx.app).get("/nope")).status).toBe(401);
    expect((await request(ctx.app).get("/nope").set("Cookie", ada.cookie)).status).toBe(404);
  });

  it("rejects an upload from a foreign Origin", async () => {
    const { ctx, ada } = await setup();
    const res = await upload(ctx, ada, pdf()).set("Origin", "https://evil.example");
    expect(res.status).toBe(403);
  });
});

describe("POST /documents", () => {
  it("stores the file, creates QUEUED document and job rows, and enqueues with the job's id", async () => {
    const { ctx, ada } = await setup();
    const res = await upload(ctx, ada, pdf(), "Annual Report.pdf");

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      document: {
        id: expect.any(String),
        title: "Annual Report",
        originalFileName: "Annual Report.pdf",
        mimeType: PDF,
        fileSize: pdf().length,
        processingStatus: "QUEUED",
        processingError: null,
        createdAt: expect.any(String),
      },
    });

    const id = res.body.document.id as string;
    const [doc] = ctx.documents.repo.documents;
    expect(doc?.workspaceId).toBe(ada.workspaceId);
    expect(doc?.storageKey).toBe(`workspaces/${ada.workspaceId}/documents/${id}/original.pdf`);
    expect(ctx.documents.storage.files.get(doc?.storageKey ?? "")).toEqual(pdf());

    const [job] = ctx.documents.repo.jobs;
    expect(job).toMatchObject({ documentId: id, status: "QUEUED", queueJobId: job?.id });
    expect(ctx.documents.queue.jobs).toEqual([{ documentId: id, processingJobId: job?.id }]);
  });

  it("keeps non-ASCII file names intact", async () => {
    const { ctx, ada } = await setup();
    const res = await upload(ctx, ada, pdf(), "Résumé – 履歴書.pdf");
    expect(res.status).toBe(201);
    expect(res.body.document.originalFileName).toBe("Résumé – 履歴書.pdf");
  });

  it("accepts a duplicate but points at the earlier document, within the same workspace only", async () => {
    const { ctx, ada } = await setup();
    const grace = await signUp(ctx, "grace@example.com");
    const first = await upload(ctx, ada, pdf("same"));
    const second = await upload(ctx, ada, pdf("same"), "copy.pdf");
    const other = await upload(ctx, grace, pdf("same"));

    expect(second.status).toBe(201);
    expect(second.body.duplicateOf).toBe(first.body.document.id);
    expect(second.body.document.id).not.toBe(first.body.document.id);
    expect(other.body.duplicateOf).toBeUndefined();
  });

  it("rejects an unsupported file with 400 and stores nothing", async () => {
    const { ctx, ada } = await setup();
    const res = await upload(ctx, ada, Buffer.from("MZ\x90\x00", "latin1"), "invoice.pdf");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("UNSUPPORTED_FILE");
    expect(ctx.documents.storage.files.size).toBe(0);
    expect(ctx.documents.repo.documents).toHaveLength(0);
  });

  it("rejects a file over the size limit with 413", async () => {
    const { ctx, ada } = await setup({ maxUploadBytes: 1024 });
    const big = Buffer.concat([pdf(), Buffer.alloc(2048, 0x20)]);
    const res = await upload(ctx, ada, big);
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("FILE_TOO_LARGE");
    expect(ctx.documents.storage.files.size).toBe(0);
  });

  it("rejects a request without a file, with a second file, or with the wrong field name", async () => {
    const { ctx, ada } = await setup();
    const noFile = await request(ctx.app).post("/documents").set("Cookie", ada.cookie).field("title", "x");
    const twoFiles = await upload(ctx, ada, pdf()).attach("file", pdf("b"), { filename: "b.pdf", contentType: PDF });
    const wrongField = await request(ctx.app)
      .post("/documents")
      .set("Cookie", ada.cookie)
      .attach("upload", pdf(), { filename: "a.pdf", contentType: PDF });

    for (const res of [noFile, twoFiles, wrongField]) expect(res.status).toBe(400);
    expect(ctx.documents.repo.documents).toHaveLength(0);
  });

  it("enforces the document limit with 409 DOCUMENT_LIMIT", async () => {
    const { ctx, ada } = await setup({ maxDocuments: 2 });
    expect((await upload(ctx, ada, pdf("1"))).status).toBe(201);
    expect((await upload(ctx, ada, pdf("2"))).status).toBe(201);

    const res = await upload(ctx, ada, pdf("3"));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("DOCUMENT_LIMIT");
    expect(ctx.documents.storage.files.size).toBe(2);
  });

  it("doesn't count deleted documents toward the limit", async () => {
    const { ctx, ada } = await setup({ maxDocuments: 1 });
    await upload(ctx, ada, pdf("1"));
    const [doc] = ctx.documents.repo.documents;
    if (doc) doc.deletedAt = new Date();
    expect((await upload(ctx, ada, pdf("2"))).status).toBe(201);
  });

  it("still returns 201 when enqueueing fails, leaving the job for the sweeper", async () => {
    const { ctx, ada } = await setup();
    ctx.documents.queue.fail = new Error("Redis down");
    const res = await upload(ctx, ada, pdf());

    expect(res.status).toBe(201);
    expect(ctx.documents.repo.jobs[0]).toMatchObject({ status: "QUEUED", queueJobId: null });
  });

  it("deletes the stored file when the database insert fails", async () => {
    const { ctx, ada } = await setup();
    ctx.documents.repo.failNextCreate = new Error("connection reset");
    const res = await upload(ctx, ada, pdf());

    expect(res.status).toBe(500);
    expect(res.body.error.message).not.toContain("connection reset");
    expect(ctx.documents.storage.files.size).toBe(0);
    expect(ctx.documents.queue.jobs).toHaveLength(0);
  });
});

describe("GET /documents", () => {
  it("lists only the caller's non-deleted documents, newest first", async () => {
    const { ctx, ada } = await setup();
    const grace = await signUp(ctx, "grace@example.com");
    const first = await upload(ctx, ada, pdf("1"), "first.pdf");
    const second = await upload(ctx, ada, pdf("2"), "second.pdf");
    const deleted = await upload(ctx, ada, pdf("3"), "deleted.pdf");
    await upload(ctx, grace, pdf("4"), "grace.pdf");
    const deletedDoc = ctx.documents.repo.documents.find((d) => d.id === deleted.body.document.id);
    if (deletedDoc) deletedDoc.deletedAt = new Date();

    const res = await request(ctx.app).get("/documents").set("Cookie", ada.cookie);
    expect(res.status).toBe(200);
    expect(res.body.documents.map((d: { id: string }) => d.id)).toEqual([second.body.document.id, first.body.document.id]);
  });
});

describe("GET /documents/:id", () => {
  it("returns the caller's document", async () => {
    const { ctx, ada } = await setup();
    const created = await upload(ctx, ada, pdf());
    const res = await request(ctx.app).get(`/documents/${created.body.document.id}`).set("Cookie", ada.cookie);
    expect(res.status).toBe(200);
    expect(res.body.document).toEqual(created.body.document);
  });

  it("returns 404 for another workspace's document, a deleted one, an unknown id and a non-UUID", async () => {
    const { ctx, ada } = await setup();
    const grace = await signUp(ctx, "grace@example.com");
    const graces = await upload(ctx, grace, pdf("g"));
    const mine = await upload(ctx, ada, pdf("m"));
    const mineDoc = ctx.documents.repo.documents.find((d) => d.id === mine.body.document.id);
    if (mineDoc) mineDoc.deletedAt = new Date();

    for (const id of [graces.body.document.id, mine.body.document.id, "00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
      const res = await request(ctx.app).get(`/documents/${id}`).set("Cookie", ada.cookie);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
    }
  });
});

describe("DELETE /documents/:id", () => {
  async function uploaded(ctx: TestContext, account: Account) {
    const res = await upload(ctx, account, pdf(String(Math.random())));
    expect(res.status).toBe(201);
    return res.body.document.id as string;
  }

  it("hides the document at once, takes its job off the queue and answers 202", async () => {
    const { ctx, ada } = await setup();
    const id = await uploaded(ctx, ada);
    const res = await request(ctx.app).delete(`/documents/${id}`).set("Cookie", ada.cookie);
    expect(res.status).toBe(202);
    expect((await request(ctx.app).get(`/documents/${id}`).set("Cookie", ada.cookie)).status).toBe(404);
    expect((await request(ctx.app).get("/documents").set("Cookie", ada.cookie)).body.documents).toEqual([]);
    expect(ctx.documents.queue.removed).toHaveLength(1);
    expect(ctx.documents.queue.jobs).toEqual([]);
  });

  it("frees a slot under the document limit", async () => {
    const { ctx, ada } = await setup({ maxDocuments: 1 });
    const id = await uploaded(ctx, ada);
    expect((await upload(ctx, ada, pdf("second"))).status).toBe(409);
    await request(ctx.app).delete(`/documents/${id}`).set("Cookie", ada.cookie);
    expect((await upload(ctx, ada, pdf("second"))).status).toBe(201);
  });

  it("answers 404 for another workspace's document, an unknown id, or a second delete", async () => {
    const { ctx, ada } = await setup();
    const bob = await signUp(ctx, "bob@example.com");
    const id = await uploaded(ctx, ada);
    expect((await request(ctx.app).delete(`/documents/${id}`).set("Cookie", bob.cookie)).status).toBe(404);
    expect((await request(ctx.app).get(`/documents/${id}`).set("Cookie", ada.cookie)).status).toBe(200);
    expect((await request(ctx.app).delete("/documents/not-a-uuid").set("Cookie", ada.cookie)).status).toBe(404);
    expect((await request(ctx.app).delete(`/documents/${id}`).set("Cookie", ada.cookie)).status).toBe(202);
    expect((await request(ctx.app).delete(`/documents/${id}`).set("Cookie", ada.cookie)).status).toBe(404);
  });

  it("deletes a document whose job is running, leaving the job to stop itself", async () => {
    const { ctx, ada } = await setup();
    const id = await uploaded(ctx, ada);
    const job = ctx.documents.repo.jobs.find((j) => j.documentId === id)!;
    job.status = "PROCESSING";
    ctx.documents.queue.running.add(job.id);
    expect((await request(ctx.app).delete(`/documents/${id}`).set("Cookie", ada.cookie)).status).toBe(202);
    expect((await request(ctx.app).get(`/documents/${id}`).set("Cookie", ada.cookie)).status).toBe(404);
    expect(ctx.documents.queue.removed).toEqual([]);
    expect(ctx.documents.queue.jobs.map((j) => j.processingJobId)).toEqual([job.id]);
  });

  it("still deletes when the queue (Redis) is down", async () => {
    const { ctx, ada } = await setup();
    const id = await uploaded(ctx, ada);
    ctx.documents.queue.fail = new Error("Connection is closed.");
    expect((await request(ctx.app).delete(`/documents/${id}`).set("Cookie", ada.cookie)).status).toBe(202);
    expect((await request(ctx.app).get(`/documents/${id}`).set("Cookie", ada.cookie)).status).toBe(404);
  });

  it("requires a session and the app's Origin", async () => {
    const { ctx, ada } = await setup();
    const id = await uploaded(ctx, ada);
    expect((await request(ctx.app).delete(`/documents/${id}`)).status).toBe(401);
    expect((await request(ctx.app).delete(`/documents/${id}`).set("Cookie", ada.cookie).set("Origin", "https://evil.example")).status).toBe(403);
    expect((await request(ctx.app).get(`/documents/${id}`).set("Cookie", ada.cookie)).status).toBe(200);
  });
});
