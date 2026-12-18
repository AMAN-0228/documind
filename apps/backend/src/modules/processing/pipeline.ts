import { UnrecoverableError } from "bullmq";
import type { Logger } from "pino";
import type { DocumentProcessingJobData } from "../../queue/queues.ts";
import { kindForMimeType } from "../documents/file-validation.ts";
import { EmbeddingError, type EmbeddingProvider } from "../embeddings/embedding-provider.ts";
import type { StorageProvider } from "../storage/storage.ts";
import { type ChunkOptions, chunkDocument } from "./chunker.ts";
import { PermanentProcessingError, PROCESSING_MESSAGES } from "./errors.ts";
import type { Extractor } from "./extract/index.ts";
import { normalizeText } from "./normalize.ts";
import type { ProcessingRepository } from "./processing.repository.ts";

export interface PipelineDeps {
  repo: ProcessingRepository;
  storage: StorageProvider;
  extract: Extractor;
  embeddings: EmbeddingProvider;
  log: Logger;
  chunkOptions?: ChunkOptions;
}

/** The parts of a BullMQ job the handler uses, so tests can pass a plain object. */
export interface ProcessingJob {
  id?: string;
  data: DocumentProcessingJobData;
  /** Attempts that already failed (0 on the first run). */
  attemptsMade: number;
  opts: { attempts?: number };
}

export type ProcessingOutcome = "completed" | "skipped" | "deleted-during-processing";

/**
 * The worker's job handler: extract → normalize → chunk → embed → idempotent write
 * (flows/upload-processing.md).
 *
 * - Permanent problems (bad file, no text, limits, embedding service rejecting the input) mark the
 *   document FAILED and throw UnrecoverableError, so BullMQ doesn't retry.
 * - Anything else is treated as transient and rethrown for BullMQ to retry; on the last attempt
 *   the document is marked FAILED first.
 * - Running a job again replaces the document's chunks rather than adding to them.
 */
export function createProcessDocumentHandler(deps: PipelineDeps) {
  return async function processDocument(job: ProcessingJob): Promise<ProcessingOutcome> {
    const { documentId, processingJobId } = job.data;
    const log = deps.log.child({ jobId: job.id ?? processingJobId, documentId });

    const document = await deps.repo.findDocument(documentId);
    if (!document) {
      log.info("Document is gone or deleted; nothing to process");
      return "skipped";
    }
    if (!(await deps.repo.markProcessing(documentId, processingJobId))) {
      log.info("Job is finished, replaced or its document deleted; nothing to process");
      return "skipped";
    }

    try {
      const kind = kindForMimeType(document.mimeType);
      if (!kind) throw new PermanentProcessingError(PROCESSING_MESSAGES.unsupportedType);
      const bytes = await readFile(deps.storage, document.storageKey);
      const extracted = await deps.extract(kind, bytes);
      if (extracted.unreadablePages) {
        log.warn({ unreadablePages: extracted.unreadablePages.slice(0, 50) }, "Some PDF pages couldn't be read and were skipped");
      }
      const pages = extracted.pages.map((page) => ({ pageNumber: page.pageNumber, text: normalizeText(page.text) }));
      const chunks = chunkDocument(pages, deps.chunkOptions);
      if (chunks.length === 0) throw new PermanentProcessingError(PROCESSING_MESSAGES.noText);

      const vectors = await deps.embeddings.embedDocuments(chunks.map((chunk) => chunk.content));
      const written = await deps.repo.completeWithChunks({
        documentId,
        processingJobId,
        chunks: chunks.map((chunk, i) => ({ ...chunk, embedding: vectors[i]! })),
        embeddingModel: deps.embeddings.model,
        embeddingDimensions: deps.embeddings.dimensions,
        pageCount: extracted.pageCount ?? null,
      });
      if (!written) {
        log.info("Document was deleted or the job replaced during processing; no chunks written");
        return "deleted-during-processing";
      }
      log.info({ chunks: chunks.length, pages: extracted.pageCount ?? null }, "Document processed");
      return "completed";
    } catch (error) {
      const permanent = asPermanent(error);
      // A missing file usually means the document was deleted and purged after this job started.
      if (permanent?.userMessage === PROCESSING_MESSAGES.fileMissing && (await isGone(deps.repo, documentId))) {
        log.info("Document was deleted during processing; its file is already purged");
        return "deleted-during-processing";
      }
      if (permanent) {
        log.warn({ reason: permanent.userMessage, cause: causeMessage(permanent) }, "Processing failed permanently");
        if (!(await deps.repo.markFailed(documentId, processingJobId, permanent.userMessage))) {
          log.info("Job had already finished; document left as it is");
        }
        throw new UnrecoverableError(permanent.userMessage);
      }
      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      log.warn({ err: errorMessage(error), attempt: job.attemptsMade + 1, lastAttempt }, "Processing attempt failed");
      if (lastAttempt && !(await deps.repo.markFailed(documentId, processingJobId, PROCESSING_MESSAGES.failedAfterRetries))) {
        log.info("Job had already finished; document left as it is");
      }
      throw error;
    }
  };
}

/** True if the document is now missing or soft-deleted. A failed check counts as not gone. */
async function isGone(repo: ProcessingRepository, documentId: string): Promise<boolean> {
  try {
    return (await repo.findDocument(documentId)) === null;
  } catch {
    return false;
  }
}

async function readFile(storage: StorageProvider, key: string): Promise<Buffer> {
  try {
    return await storage.read(key);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") {
      throw new PermanentProcessingError(PROCESSING_MESSAGES.fileMissing, { cause: error });
    }
    throw error;
  }
}

function asPermanent(error: unknown): PermanentProcessingError | null {
  if (error instanceof PermanentProcessingError) return error;
  if (error instanceof EmbeddingError && !error.retryable) {
    return new PermanentProcessingError(PROCESSING_MESSAGES.embeddingRejected, { cause: error });
  }
  return null;
}

/** Error messages only: never the error object, which could carry file content in its fields. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 500) : "unknown error";
}

function causeMessage(error: PermanentProcessingError): string | undefined {
  return error.cause === undefined ? undefined : errorMessage(error.cause);
}
