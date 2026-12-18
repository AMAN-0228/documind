import type { EmbeddingProvider } from "../embeddings/embedding-provider.ts";
import type { RetrievalRepository, RetrievedChunk } from "./retrieval.repository.ts";

/** Chunks retrieved per question (flows/rag-chat.md). */
export const RETRIEVAL_TOP_K = 6;

/** Embeds a question with the same provider and model as the chunks (D-22), then searches the workspace. */
export class RetrievalService {
  constructor(
    private readonly deps: { repo: RetrievalRepository; embeddings: EmbeddingProvider; k?: number },
  ) {}

  /** Throws the provider's EmbeddingError if the question can't be embedded. */
  async retrieve(workspaceId: string, question: string): Promise<RetrievedChunk[]> {
    const vector = await this.deps.embeddings.embedQuery(question);
    return this.deps.repo.search({
      workspaceId,
      embeddingModel: this.deps.embeddings.model,
      vector,
      k: this.deps.k ?? RETRIEVAL_TOP_K,
    });
  }
}
