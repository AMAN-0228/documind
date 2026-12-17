import mammoth from "mammoth";
import { PermanentProcessingError, PROCESSING_MESSAGES } from "../errors.ts";
import { type ExtractedDocument, MAX_EXTRACTED_CHARS } from "./types.ts";
import { inspectZip, MAX_ZIP_ENTRIES, MAX_ZIP_UNCOMPRESSED_BYTES } from "./zip-inspect.ts";

/**
 * Raw text of a Word file; mammoth separates paragraphs with blank lines. The archive's declared
 * size is checked first, because mammoth unpacks the whole file in memory.
 */
export async function extractDocx(bytes: Buffer): Promise<ExtractedDocument> {
  const zip = inspectZip(bytes);
  if (!zip) throw new PermanentProcessingError(PROCESSING_MESSAGES.corruptDocx);
  if (zip.entries > MAX_ZIP_ENTRIES || zip.uncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
    throw new PermanentProcessingError(PROCESSING_MESSAGES.docxTooLarge);
  }

  let text: string;
  try {
    text = (await mammoth.extractRawText({ buffer: bytes })).value;
  } catch (error) {
    throw new PermanentProcessingError(PROCESSING_MESSAGES.corruptDocx, { cause: error });
  }
  if (text.length > MAX_EXTRACTED_CHARS) throw new PermanentProcessingError(PROCESSING_MESSAGES.textTooLong);
  return { pages: [{ text }] };
}
