import type { Db } from "../../lib/prisma.ts";

export type ProcessingStatus = "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";

/** What the API returns for a document. `fileSize` is a number: the DB column is BIGINT, which JSON can't carry. */
export interface DocumentView {
  id: string;
  title: string;
  originalFileName: string;
  mimeType: string;
  fileSize: number;
  processingStatus: ProcessingStatus;
  processingError: string | null;
  createdAt: Date;
}

export interface NewDocument {
  id: string;
  workspaceId: string;
  title: string;
  storageKey: string;
  originalFileName: string;
  mimeType: string;
  fileSize: number;
  checksum: string;
  processingJobId: string;
}

export class DocumentLimitError extends Error {
  constructor() {
    super("Document limit reached");
    this.name = "DocumentLimitError";
  }
}

/** Database access for documents. Every read is scoped by workspace and excludes soft-deleted rows. */
export interface DocumentsRepository {
  countActive(workspaceId: string): Promise<number>;
  /** Id of a non-deleted document in the workspace with this checksum, if any. */
  findByChecksum(workspaceId: string, checksum: string): Promise<string | null>;
  /**
   * Inserts the document and its processing job (both QUEUED) in one transaction, after locking
   * the workspace row and re-checking the limit, so parallel uploads can't exceed it.
   * Throws DocumentLimitError.
   */
  createWithJob(doc: NewDocument, maxDocuments: number): Promise<DocumentView>;
  setQueueJobId(processingJobId: string, queueJobId: string): Promise<void>;
  /** Newest first. */
  list(workspaceId: string): Promise<DocumentView[]>;
  get(workspaceId: string, documentId: string): Promise<DocumentView | null>;
  /**
   * Marks the document deleted (D-19): from now on it is hidden from lists, retrieval and chat.
   * Returns its unfinished processing job ids (to remove from the queue), or null if the document
   * is missing, in another workspace or already deleted. The sweeper purges it later (D-43).
   */
  softDelete(workspaceId: string, documentId: string): Promise<{ processingJobIds: string[] } | null>;
}

const viewSelect = {
  id: true,
  title: true,
  originalFileName: true,
  mimeType: true,
  fileSize: true,
  processingStatus: true,
  processingError: true,
  createdAt: true,
} as const;

function toView<T extends { fileSize: bigint }>(row: T): Omit<T, "fileSize"> & { fileSize: number } {
  return { ...row, fileSize: Number(row.fileSize) };
}

export function createPrismaDocumentsRepository(db: Db): DocumentsRepository {
  return {
    countActive(workspaceId) {
      return db.document.count({ where: { workspaceId, deletedAt: null } });
    },

    async findByChecksum(workspaceId, checksum) {
      const row = await db.document.findFirst({
        where: { workspaceId, checksum, deletedAt: null },
        select: { id: true },
        orderBy: { createdAt: "asc" },
      });
      return row?.id ?? null;
    },

    async createWithJob(doc, maxDocuments) {
      return db.$transaction(async (tx) => {
        // Serializes uploads per workspace so count-then-insert can't race past the limit.
        await tx.$queryRaw`SELECT id FROM workspaces WHERE id = ${doc.workspaceId}::uuid FOR UPDATE`;
        const active = await tx.document.count({ where: { workspaceId: doc.workspaceId, deletedAt: null } });
        if (active >= maxDocuments) throw new DocumentLimitError();

        const { processingJobId, fileSize, ...fields } = doc;
        const created = await tx.document.create({
          data: { ...fields, fileSize: BigInt(fileSize), processingStatus: "QUEUED" },
          select: viewSelect,
        });
        await tx.processingJob.create({ data: { id: processingJobId, documentId: doc.id, status: "QUEUED" } });
        return toView(created);
      });
    },

    async setQueueJobId(processingJobId, queueJobId) {
      await db.processingJob.update({ where: { id: processingJobId }, data: { queueJobId } });
    },

    async list(workspaceId) {
      const rows = await db.document.findMany({
        where: { workspaceId, deletedAt: null },
        select: viewSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      return rows.map(toView);
    },

    async get(workspaceId, documentId) {
      const row = await db.document.findFirst({ where: { id: documentId, workspaceId, deletedAt: null }, select: viewSelect });
      return row ? toView(row) : null;
    },

    async softDelete(workspaceId, documentId) {
      // The document row is updated (locked) first, then jobs are read: the document → job lock order.
      return db.$transaction(async (tx) => {
        const deleted = await tx.document.updateMany({
          where: { id: documentId, workspaceId, deletedAt: null },
          data: { deletedAt: new Date() },
        });
        if (deleted.count === 0) return null;
        const jobs = await tx.processingJob.findMany({
          where: { documentId, status: { in: ["QUEUED", "PROCESSING"] } },
          select: { id: true },
        });
        return { processingJobIds: jobs.map((job) => job.id) };
      });
    },
  };
}
