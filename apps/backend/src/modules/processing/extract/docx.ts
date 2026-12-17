import mammoth from "mammoth";
import { PermanentProcessingError, PROCESSING_MESSAGES } from "../errors.ts";
import { type ExtractedDocument, MAX_EXTRACTED_CHARS } from "./types.ts";
import { inspectZip, MAX_ZIP_ENTRIES, MAX_ZIP_UNCOMPRESSED_BYTES, measureZip } from "./zip-inspect.ts";

/**
 * Raw text of a Word file; mammoth separates paragraphs with blank lines.
 *
 * mammoth (via JSZip) unpacks every entry in full in memory and only then compares it with the
 * declared size, so a crafted file can declare small sizes and unpack to gigabytes. Before mammoth
 * runs, the archive is checked twice: declared sizes (cheap), then every entry unpacked with a hard
 * cap on the total (real sizes, D-40). Memory for that check is bounded by the 50 MB budget.
 */
export async function extractDocx(bytes: Buffer): Promise<ExtractedDocument> {
  const zip = inspectZip(bytes);
  if (!zip) throw new PermanentProcessingError(PROCESSING_MESSAGES.corruptDocx);
  if (zip.entries.length > MAX_ZIP_ENTRIES || zip.declaredBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
    throw new PermanentProcessingError(PROCESSING_MESSAGES.docxTooLarge);
  }
  const realBytes = measureZip(bytes, zip, MAX_ZIP_UNCOMPRESSED_BYTES);
  if (realBytes === "too-large") throw new PermanentProcessingError(PROCESSING_MESSAGES.docxTooLarge);
  if (realBytes === null) throw new PermanentProcessingError(PROCESSING_MESSAGES.corruptDocx);

  let text: string;
  try {
    text = (await mammoth.extractRawText({ buffer: bytes })).value;
  } catch (error) {
    throw new PermanentProcessingError(PROCESSING_MESSAGES.corruptDocx, { cause: error });
  }
  if (text.length > MAX_EXTRACTED_CHARS) throw new PermanentProcessingError(PROCESSING_MESSAGES.textTooLong);
  return { pages: [{ text }] };
}
