/** Shapes returned by the Express API (flows/auth.md, upload-processing.md, rag-chat.md). Dates are ISO strings. */

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Workspace {
  id: string;
  name: string;
}

export type ProcessingStatus = "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";

export interface DocumentItem {
  id: string;
  title: string;
  originalFileName: string;
  mimeType: string;
  fileSize: number;
  processingStatus: ProcessingStatus;
  processingError: string | null;
  createdAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface Citation {
  label: string;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  pageStart: number | null;
  pageEnd: number | null;
  chunkIndex: number;
  excerpt: string;
}

export interface Message {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  status: "COMPLETED" | "FAILED";
  citations: Citation[];
  createdAt: string;
}
