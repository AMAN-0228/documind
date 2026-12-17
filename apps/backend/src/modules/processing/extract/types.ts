/** Text extracted from a file. PDF pages carry a 1-based page number; DOCX and TXT have one page without one. */
export interface ExtractedPage {
  pageNumber?: number;
  text: string;
}

export interface ExtractedDocument {
  pages: ExtractedPage[];
  /** PDF only. */
  pageCount?: number;
  /** PDF only: pages that couldn't be parsed and were kept as empty text. */
  unreadablePages?: number[];
}

/**
 * Upper bound on extracted characters (about 500k tokens, ~1,000 chunks). Upload limits file size,
 * not text size: a small compressed file can hold far more text than the worker should embed.
 */
export const MAX_EXTRACTED_CHARS = 2_000_000;
