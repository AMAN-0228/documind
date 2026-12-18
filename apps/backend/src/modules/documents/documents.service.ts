import { createHash, randomUUID } from "node:crypto";
import type { Logger } from "pino";
import { AppError, describeError, notFound } from "../../lib/errors.ts";
import type { ProcessingQueue } from "../../queue/enqueue.ts";
import type { StorageProvider } from "../storage/storage.ts";
import { DocumentLimitError, type DocumentsRepository, type DocumentView } from "./documents.repository.ts";
import { validateUpload } from "./file-validation.ts";

export interface UploadedFile {
  originalName: string;
  mimeType: string;
  bytes: Buffer;
}

export interface UploadResult {
  document: DocumentView;
  /** Set when a non-deleted document in the workspace has identical bytes. The upload is still accepted. */
  duplicateOf?: string;
}

const documentLimit = (max: number) =>
  new AppError(409, "DOCUMENT_LIMIT", `You can have at most ${max} documents. Delete one to upload another.`);

export class DocumentsService {
  constructor(
    private readonly deps: {
      repo: DocumentsRepository;
      storage: StorageProvider;
      queue: ProcessingQueue;
      maxDocuments: number;
    },
  ) {}

  /** Upload flow from flows/upload-processing.md, steps 3–9. The caller has already authenticated and size-limited. */
  async upload(workspaceId: string, file: UploadedFile, log: Logger): Promise<UploadResult> {
    const { repo, storage, queue, maxDocuments } = this.deps;
    const validated = validateUpload(file);

    // Cheap early rejection before writing anything; createWithJob re-checks under a lock.
    if ((await repo.countActive(workspaceId)) >= maxDocuments) throw documentLimit(maxDocuments);

    const checksum = createHash("sha256").update(file.bytes).digest("hex");
    const duplicateOf = await repo.findByChecksum(workspaceId, checksum);

    const documentId = randomUUID();
    const processingJobId = randomUUID();
    // Generated from ids only: the user's file name never reaches a path.
    const storageKey = `workspaces/${workspaceId}/documents/${documentId}/original.${validated.kind}`;
    await storage.write(storageKey, file.bytes);

    let document: DocumentView;
    try {
      document = await repo.createWithJob(
        {
          id: documentId,
          workspaceId,
          title: validated.title,
          storageKey,
          originalFileName: validated.fileName,
          mimeType: validated.mimeType,
          fileSize: file.bytes.length,
          checksum,
          processingJobId,
        },
        maxDocuments,
      );
    } catch (err) {
      // No row points at the file, so nothing would ever clean it up. Best effort.
      await storage.delete(storageKey).catch((deleteErr: unknown) => {
        log.warn({ err: deleteErr, documentId }, "Could not delete file after a failed document insert");
      });
      if (err instanceof DocumentLimitError) throw documentLimit(maxDocuments);
      throw err;
    }

    try {
      const queueJobId = await queue.enqueueProcessing({ documentId, processingJobId });
      await repo.setQueueJobId(processingJobId, queueJobId);
    } catch (err) {
      // The rows are QUEUED with queue_job_id null; the sweeper re-enqueues them (D-27, Step 4).
      log.error({ err, documentId, processingJobId }, "Enqueueing failed; the sweeper will retry");
    }

    return duplicateOf ? { document, duplicateOf } : { document };
  }

  list(workspaceId: string): Promise<DocumentView[]> {
    return this.deps.repo.list(workspaceId);
  }

  /**
   * Deletes a document (flows/deletion.md): hidden right away, then its queued jobs are taken off
   * the queue. Removing jobs is best effort: if Redis is down or a job is running, the worker finds
   * the document deleted and stops (D-28), and the sweeper purges the file and rows (D-43).
   */
  async delete(workspaceId: string, documentId: string, log: Logger): Promise<void> {
    const deleted = await this.deps.repo.softDelete(workspaceId, documentId);
    if (!deleted) throw notFound("Document");
    for (const processingJobId of deleted.processingJobIds) {
      try {
        await this.deps.queue.removeProcessing(processingJobId);
      } catch (err) {
        log.warn({ documentId, processingJobId, err: describeError(err) }, "Could not remove the job from the queue; the worker will skip it");
      }
    }
  }

  async get(workspaceId: string, documentId: string): Promise<DocumentView> {
    const document = await this.deps.repo.get(workspaceId, documentId);
    if (!document) throw notFound("Document");
    return document;
  }
}
