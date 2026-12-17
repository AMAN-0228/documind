/**
 * A failure that retrying can't fix (corrupt, unsupported or empty file, limits exceeded).
 * The pipeline marks the document FAILED with `userMessage` and tells BullMQ not to retry.
 * `userMessage` is shown to the user: short and human, never file content or a stack trace.
 */
export class PermanentProcessingError extends Error {
  constructor(
    readonly userMessage: string,
    options?: { cause?: unknown },
  ) {
    super(userMessage, options);
    this.name = "PermanentProcessingError";
  }
}

/** Messages shown to users when processing fails. */
export const PROCESSING_MESSAGES = {
  unsupportedType: "This file type is not supported.",
  fileMissing: "The uploaded file is missing. Please upload it again.",
  noText: "No extractable text found. Scanned documents are not supported yet.",
  corruptPdf: "This PDF could not be read. It may be damaged.",
  encryptedPdf: "This PDF is password-protected. Remove the password and upload it again.",
  tooManyPages: "This PDF has too many pages to process.",
  corruptDocx: "This Word file could not be read. It may be damaged.",
  docxTooLarge: "This Word file is too large to process once unpacked.",
  textTooLong: "This document has too much text to process.",
  invalidText: "This text file is not valid UTF-8.",
  embeddingRejected: "The embedding service could not process this document.",
  failedAfterRetries: "Processing failed after several attempts. Please upload the document again later.",
} as const;
