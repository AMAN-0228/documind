import type { Db } from "../../lib/prisma.ts";
import { toVectorLiteral } from "../embeddings/embedding-provider.ts";

/** A chunk found by vector search, with what a citation needs. */
export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  /** Cosine similarity, 1 = identical direction. */
  similarity: number;
}

export interface SearchInput {
  workspaceId: string;
  /** Only documents indexed with this model are searched (D-22: never compare vectors of different models). */
  embeddingModel: string;
  vector: number[];
  k: number;
}

export interface RetrievalRepository {
  /** The k chunks nearest to `vector` in the workspace's COMPLETED, non-deleted documents, most similar first. */
  search(input: SearchInput): Promise<RetrievedChunk[]>;
}

interface ChunkRow {
  id: string;
  document_id: string;
  title: string;
  chunk_index: number;
  page_start: number | null;
  page_end: number | null;
  content: string;
  similarity: number;
}

/**
 * Raw SQL (vectors can't go through Prisma's query builder). Scoped by workspace in the query itself.
 *
 * When the planner walks the HNSW index, it takes the nearest neighbours first (`hnsw.ef_search`,
 * 40) and the WHERE clause filters them afterwards, so a workspace with few chunks among many
 * others' could get fewer than k rows, or none. `hnsw.iterative_scan` makes the index keep scanning
 * until k rows pass the filter (pgvector ≥ 0.8; pgvector 1.0 turns it on by default). It is set
 * explicitly per transaction so retrieval doesn't depend on the server's version or settings.
 */
export function createPrismaRetrievalRepository(db: Db): RetrievalRepository {
  return {
    async search({ workspaceId, embeddingModel, vector, k }) {
      const literal = toVectorLiteral(vector);
      const rows = await db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hnsw.iterative_scan = strict_order`;
        return tx.$queryRaw<ChunkRow[]>`
          SELECT c.id, c.document_id, d.title, c.chunk_index, c.page_start, c.page_end, c.content,
                 1 - (c.embedding <=> ${literal}::vector) AS similarity
          FROM document_chunks c
          JOIN documents d ON d.id = c.document_id
          WHERE c.workspace_id = ${workspaceId}::uuid
            AND d.workspace_id = ${workspaceId}::uuid
            AND d.deleted_at IS NULL
            AND d.processing_status = 'COMPLETED'
            AND d.embedding_model = ${embeddingModel}
          ORDER BY c.embedding <=> ${literal}::vector
          LIMIT ${k}`;
      });
      return rows.map((row) => ({
        chunkId: row.id,
        documentId: row.document_id,
        documentTitle: row.title,
        chunkIndex: row.chunk_index,
        pageStart: row.page_start,
        pageEnd: row.page_end,
        content: row.content,
        similarity: Number(row.similarity),
      }));
    },
  };
}
