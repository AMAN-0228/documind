import { PermanentProcessingError, PROCESSING_MESSAGES } from "../errors.ts";
import { type ExtractedDocument, MAX_EXTRACTED_CHARS } from "./types.ts";

/** Upload already checked strict UTF-8; decode again strictly so a bad file can't slip through. */
export function extractTxt(bytes: Buffer): ExtractedDocument {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch (error) {
    throw new PermanentProcessingError(PROCESSING_MESSAGES.invalidText, { cause: error });
  }
  if (text.length > MAX_EXTRACTED_CHARS) throw new PermanentProcessingError(PROCESSING_MESSAGES.textTooLong);
  return { pages: [{ text }] };
}
