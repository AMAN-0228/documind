import type { Citation, ProcessingStatus } from "./types.ts";

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function fileKind(mimeType: string): string {
  if (mimeType === "application/pdf") return "PDF";
  if (mimeType === "text/plain") return "TXT";
  if (mimeType.includes("wordprocessingml")) return "DOCX";
  return "File";
}

export const STATUS_LABELS: Record<ProcessingStatus, string> = {
  QUEUED: "Queued",
  PROCESSING: "Processing",
  COMPLETED: "Ready",
  FAILED: "Failed",
};

/** True while the worker may still change the status, so the list keeps polling. */
export function isInProgress(status: ProcessingStatus): boolean {
  return status === "QUEUED" || status === "PROCESSING";
}

/** "p. 3", "pp. 3–5", or "" for TXT/DOCX (no pages). */
export function formatPages(citation: Pick<Citation, "pageStart" | "pageEnd">): string {
  const { pageStart, pageEnd } = citation;
  if (pageStart === null) return "";
  if (pageEnd === null || pageEnd === pageStart) return `p. ${pageStart}`;
  return `pp. ${pageStart}–${pageEnd}`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** The API stores "" until the first question sets the title. */
export function conversationTitle(title: string): string {
  return title.trim() || "New chat";
}
