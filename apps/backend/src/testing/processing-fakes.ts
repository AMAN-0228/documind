import { createHash } from "node:crypto";
import { pino } from "pino";
import { EMBEDDING_DIMENSIONS, type EmbeddingProvider } from "../modules/embeddings/embedding-provider.ts";
import type {
  CompletedProcessing,
  EmbeddedChunk,
  ProcessingDocument,
  ProcessingRepository,
} from "../modules/processing/processing.repository.ts";
import type { ProcessingStatus } from "../modules/documents/documents.repository.ts";

export const silentLogger = pino({ level: "silent" });

/** Deterministic vectors derived from a hash of the text. Never calls a real model. */
export class FakeEmbeddingProvider implements EmbeddingProvider {
  readonly model = "fake-embedding";
  readonly dimensions = EMBEDDING_DIMENSIONS;
  calls: string[][] = [];
  failWith: Error | null = null;

  async embedDocuments(texts: string[]): Promise<number[][]> {
    this.calls.push(texts);
    if (this.failWith) throw this.failWith;
    return texts.map((text) => fakeVector(text));
  }

  async embedQuery(text: string): Promise<number[]> {
    return fakeVector(text);
  }
}

export function fakeVector(text: string): number[] {
  const seed = createHash("sha256").update(text).digest();
  return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (seed[i % seed.length]! - 128) / 128);
}

export interface FakeDocumentRow extends ProcessingDocument {
  deleted: boolean;
  status: ProcessingStatus;
  error: string | null;
  embeddingModel: string | null;
  pageCount: number | null;
}

export interface FakeJobRow {
  id: string;
  documentId: string;
  status: ProcessingStatus;
  attempts: number;
  error: string | null;
}

/** In-memory ProcessingRepository with the same rules as the Prisma one. */
export class InMemoryProcessingRepository implements ProcessingRepository {
  documents = new Map<string, FakeDocumentRow>();
  jobs = new Map<string, FakeJobRow>();
  chunks = new Map<string, EmbeddedChunk[]>();
  /** Runs inside completeWithChunks before the deletion re-check (e.g. to delete the document). */
  beforeComplete: (() => void) | null = null;

  addDocument(doc: Partial<FakeDocumentRow> & { id: string }, jobId: string): void {
    this.documents.set(doc.id, {
      workspaceId: "ws-1",
      storageKey: `workspaces/ws-1/documents/${doc.id}/original.txt`,
      mimeType: "text/plain",
      deleted: false,
      status: "QUEUED",
      error: null,
      embeddingModel: null,
      pageCount: null,
      ...doc,
    });
    this.jobs.set(jobId, { id: jobId, documentId: doc.id, status: "QUEUED", attempts: 0, error: null });
  }

  async findDocument(documentId: string) {
    const doc = this.documents.get(documentId);
    if (!doc || doc.deleted) return null;
    return { id: doc.id, workspaceId: doc.workspaceId, storageKey: doc.storageKey, mimeType: doc.mimeType };
  }

  async markProcessing(documentId: string, jobId: string) {
    const job = this.jobs.get(jobId);
    const doc = this.documents.get(documentId);
    if (!job || job.documentId !== documentId || !["QUEUED", "PROCESSING"].includes(job.status)) return false;
    if (!doc || doc.deleted) return false;
    job.status = "PROCESSING";
    job.attempts++;
    job.error = null;
    doc.status = "PROCESSING";
    doc.error = null;
    return true;
  }

  async completeWithChunks(result: CompletedProcessing) {
    this.beforeComplete?.();
    const doc = this.documents.get(result.documentId);
    const job = this.jobs.get(result.processingJobId);
    if (!doc || doc.deleted || !job || job.status !== "PROCESSING") return false;
    this.chunks.set(result.documentId, result.chunks);
    doc.status = "COMPLETED";
    doc.error = null;
    doc.embeddingModel = result.embeddingModel;
    doc.pageCount = result.pageCount;
    job.status = "COMPLETED";
    return true;
  }

  async markFailed(documentId: string, jobId: string, message: string) {
    const job = this.jobs.get(jobId);
    if (!job || job.documentId !== documentId || !["QUEUED", "PROCESSING"].includes(job.status)) return false;
    job.status = "FAILED";
    job.error = message;
    const doc = this.documents.get(documentId);
    if (doc && !doc.deleted) {
      doc.status = "FAILED";
      doc.error = message;
    }
    return true;
  }
}
