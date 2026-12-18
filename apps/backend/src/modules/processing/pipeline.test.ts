import { UnrecoverableError } from "bullmq";
import { beforeEach, describe, expect, it } from "vitest";
import { InMemoryStorage } from "../../testing/fakes.ts";
import { buildPdf } from "../../testing/document-fixtures.ts";
import { FakeEmbeddingProvider, InMemoryProcessingRepository, silentLogger } from "../../testing/processing-fakes.ts";
import { EmbeddingError } from "../embeddings/embedding-provider.ts";
import { PermanentProcessingError, PROCESSING_MESSAGES } from "./errors.ts";
import { extractText, type Extractor } from "./extract/index.ts";
import { createProcessDocumentHandler, type PipelineDeps, type ProcessingJob } from "./pipeline.ts";

const DOC = "doc-1";
const JOB = "job-1";
const PDF = "application/pdf";

let repo: InMemoryProcessingRepository;
let storage: InMemoryStorage;
let embeddings: FakeEmbeddingProvider;

beforeEach(() => {
  repo = new InMemoryProcessingRepository();
  storage = new InMemoryStorage();
  embeddings = new FakeEmbeddingProvider();
});

async function addDocument(bytes: Buffer, mimeType = "text/plain") {
  const storageKey = `workspaces/ws-1/documents/${DOC}/original`;
  repo.addDocument({ id: DOC, storageKey, mimeType }, JOB);
  await storage.write(storageKey, bytes);
}

function handler(overrides: Partial<PipelineDeps> = {}) {
  return createProcessDocumentHandler({
    repo,
    storage,
    extract: extractText,
    embeddings,
    log: silentLogger,
    chunkOptions: { targetTokens: 50, overlapTokens: 10 },
    ...overrides,
  });
}

const job = (attemptsMade = 0, attempts = 3): ProcessingJob => ({
  id: JOB,
  data: { documentId: DOC, processingJobId: JOB },
  attemptsMade,
  opts: { attempts },
});

const paragraphs = (n: number) => Array.from({ length: n }, (_, i) => `Paragraph ${i} says something useful about topic ${i}.`).join("\n\n");

describe("processDocument", () => {
  it("chunks, embeds and completes a document, with document and job in step", async () => {
    await addDocument(Buffer.from(paragraphs(12)));
    expect(await handler()(job())).toBe("completed");

    const chunks = repo.chunks.get(DOC)!;
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i) => i));
    expect(chunks.every((c) => c.embedding.length === 768)).toBe(true);
    expect(repo.documents.get(DOC)).toMatchObject({ status: "COMPLETED", error: null, embeddingModel: "fake-embedding" });
    expect(repo.jobs.get(JOB)).toMatchObject({ status: "COMPLETED", attempts: 1 });
  });

  it("records PDF page ranges and the page count", async () => {
    await addDocument(buildPdf([["Page one text."], ["Page two text."]]), PDF);
    await handler()(job());
    expect(repo.documents.get(DOC)!.pageCount).toBe(2);
    expect(repo.chunks.get(DOC)!.map((c) => [c.pageStart, c.pageEnd])).toEqual([[1, 2]]);
  });

  it("replaces chunks when a job runs again instead of duplicating them", async () => {
    await addDocument(Buffer.from(paragraphs(12)));
    await handler()(job());
    const first = repo.chunks.get(DOC)!;
    repo.jobs.get(JOB)!.status = "PROCESSING"; // a retry of the same job after a lost completion
    await handler()(job(1));
    expect(repo.chunks.get(DOC)).toHaveLength(first.length);
  });

  it("does nothing for a deleted document", async () => {
    await addDocument(Buffer.from("text"));
    repo.documents.get(DOC)!.deleted = true;
    expect(await handler()(job())).toBe("skipped");
    expect(embeddings.calls).toHaveLength(0);
    expect(repo.jobs.get(JOB)!.attempts).toBe(0);
  });

  it("does nothing for a job that is already finished", async () => {
    await addDocument(Buffer.from("text"));
    repo.jobs.get(JOB)!.status = "FAILED";
    expect(await handler()(job())).toBe("skipped");
    expect(embeddings.calls).toHaveLength(0);
  });

  it("writes no chunks when the document is deleted during processing", async () => {
    await addDocument(Buffer.from(paragraphs(3)));
    repo.beforeComplete = () => {
      repo.documents.get(DOC)!.deleted = true;
    };
    expect(await handler()(job())).toBe("deleted-during-processing");
    expect(repo.chunks.has(DOC)).toBe(false);
  });

  it("fails a scanned PDF permanently with the readable message", async () => {
    await addDocument(buildPdf([[]]), PDF);
    await expect(handler()(job())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(repo.documents.get(DOC)).toMatchObject({ status: "FAILED", error: PROCESSING_MESSAGES.noText });
    expect(repo.jobs.get(JOB)).toMatchObject({ status: "FAILED", error: PROCESSING_MESSAGES.noText });
  });

  it("fails whitespace-only text permanently", async () => {
    await addDocument(Buffer.from(" \n\n \t "));
    await expect(handler()(job())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(repo.documents.get(DOC)!.error).toBe(PROCESSING_MESSAGES.noText);
  });

  it("fails permanently when the stored file is missing", async () => {
    repo.addDocument({ id: DOC, storageKey: "workspaces/ws-1/documents/doc-1/original.txt" }, JOB);
    await expect(handler()(job())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(repo.documents.get(DOC)!.error).toBe(PROCESSING_MESSAGES.fileMissing);
  });

  it("ends quietly when the document is deleted and purged before its file is read", async () => {
    await addDocument(Buffer.from("text"));
    const realRead = storage.read.bind(storage);
    storage.read = async (key) => {
      repo.documents.get(DOC)!.deleted = true;
      await storage.delete(key);
      return realRead(key);
    };
    expect(await handler()(job())).toBe("deleted-during-processing");
    expect(repo.documents.get(DOC)!.error).toBeNull();
    expect(repo.jobs.get(JOB)!.status).toBe("PROCESSING");
  });

  it("fails permanently when the embedding service rejects the input", async () => {
    await addDocument(Buffer.from("text"));
    embeddings.failWith = new EmbeddingError("Ollama returned 400", false);
    await expect(handler()(job())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(repo.documents.get(DOC)!.error).toBe(PROCESSING_MESSAGES.embeddingRejected);
  });

  it("rethrows a transient error for BullMQ to retry and leaves the document processing", async () => {
    await addDocument(Buffer.from("text"));
    const outage = new EmbeddingError("Ollama is unreachable", true);
    embeddings.failWith = outage;
    await expect(handler()(job(0))).rejects.toBe(outage);
    expect(repo.documents.get(DOC)).toMatchObject({ status: "PROCESSING", error: null });
    expect(repo.jobs.get(JOB)).toMatchObject({ status: "PROCESSING", attempts: 1 });

    // Recovers once the service is back.
    embeddings.failWith = null;
    expect(await handler()(job(1))).toBe("completed");
    expect(repo.jobs.get(JOB)!.attempts).toBe(2);
  });

  it("marks the document FAILED on the last attempt of a transient error", async () => {
    await addDocument(Buffer.from("text"));
    embeddings.failWith = new Error("connection reset");
    await expect(handler()(job(2, 3))).rejects.toThrow("connection reset");
    expect(repo.documents.get(DOC)).toMatchObject({ status: "FAILED", error: PROCESSING_MESSAGES.failedAfterRetries });
    expect(repo.jobs.get(JOB)!.status).toBe("FAILED");
  });

  it("leaves a document another run already completed alone when this run fails", async () => {
    await addDocument(Buffer.from("text"));
    // Another run of the same job completes the document while this one is still embedding.
    embeddings.embedDocuments = async (texts) => {
      repo.jobs.get(JOB)!.status = "COMPLETED";
      repo.documents.get(DOC)!.status = "COMPLETED";
      throw new EmbeddingError(`rejected ${texts.length}`, false);
    };
    await expect(handler()(job())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(repo.documents.get(DOC)).toMatchObject({ status: "COMPLETED", error: null });
    expect(repo.jobs.get(JOB)!.status).toBe("COMPLETED");
  });

  it("never shows internal error text to the user", async () => {
    await addDocument(Buffer.from("text"));
    const extract: Extractor = () => Promise.reject(new PermanentProcessingError("Readable reason", { cause: new Error("stack-ish detail") }));
    await expect(handler({ extract })(job())).rejects.toThrow("Readable reason");
    expect(repo.documents.get(DOC)!.error).toBe("Readable reason");
  });
});
